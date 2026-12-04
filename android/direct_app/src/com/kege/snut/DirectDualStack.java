package com.kege.snut;

import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Pure-Java Happy Eyeballs helper for HTTPS origins with both A and AAAA records.
 * Avoids 15s serial connect stalls when one address family is unreachable while keeping
 * strict SNI, Android system CA trust, and standard hostname verification intact.
 */
final class DirectDualStack {
    private static final long CACHE_TTL_NS = TimeUnit.MINUTES.toNanos(5);
    private static final int STAGGER_MS = 150;
    private static final int PROBE_TIMEOUT_MS = 3000;

    private static final class CachedEndpoint {
        final InetAddress address;
        final long expiresAtNs;

        CachedEndpoint(InetAddress address, long expiresAtNs) {
            this.address = address;
            this.expiresAtNs = expiresAtNs;
        }
    }

    private static final ConcurrentHashMap<String, CachedEndpoint> CACHE = new ConcurrentHashMap<>();

    private DirectDualStack() {}

    static InetAddress resolveFastest(String host, int port) {
        if (host == null || host.isEmpty()) return null;
        String normalizedHost = host.toLowerCase(Locale.ROOT);
        int effectivePort = port > 0 ? port : 443;
        String key = normalizedHost + ":" + effectivePort;
        long now = System.nanoTime();
        CachedEndpoint cached = CACHE.get(key);
        if (cached != null) {
            if (now < cached.expiresAtNs) return cached.address;
            CACHE.remove(key, cached);
        }

        InetAddress[] all;
        try {
            all = InetAddress.getAllByName(normalizedHost);
        } catch (Exception ignored) {
            return null;
        }
        List<InetAddress> ipv4 = new ArrayList<>();
        List<InetAddress> ipv6 = new ArrayList<>();
        for (InetAddress address : all) {
            if (address instanceof Inet4Address) ipv4.add(address);
            else if (address instanceof Inet6Address) ipv6.add(address);
        }
        if (ipv4.isEmpty() || ipv6.isEmpty()) return null;

        InetAddress winner = raceAddresses(ipv4.get(0), ipv6.get(0), effectivePort, STAGGER_MS, PROBE_TIMEOUT_MS);
        if (winner != null) {
            CACHE.put(key, new CachedEndpoint(winner, System.nanoTime() + CACHE_TTL_NS));
        }
        return winner;
    }

    static void invalidate(String host) {
        if (host == null || host.isEmpty()) return;
        String prefix = host.toLowerCase(Locale.ROOT) + ":";
        for (Iterator<Map.Entry<String, CachedEndpoint>> it = CACHE.entrySet().iterator(); it.hasNext(); ) {
            if (it.next().getKey().startsWith(prefix)) it.remove();
        }
    }

    static InetAddress raceAddresses(InetAddress first, InetAddress second, int port, int staggerMs, int timeoutMs) {
        if (first == null && second == null) return null;
        if (second == null) return tryConnect(first, port, timeoutMs) ? first : null;
        if (first == null) return tryConnect(second, port, timeoutMs) ? second : null;

        AtomicReference<InetAddress> winner = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        CountDownLatch firstFinished = new CountDownLatch(1);
        AtomicInteger remaining = new AtomicInteger(2);

        Thread t1 = new Thread(() -> {
            try {
                if (tryConnect(first, port, timeoutMs)) {
                    winner.compareAndSet(null, first);
                    done.countDown();
                }
            } finally {
                firstFinished.countDown();
                if (remaining.decrementAndGet() == 0) done.countDown();
            }
        }, "kege-dualstack-1");
        t1.setDaemon(true);

        Thread t2 = new Thread(() -> {
            try {
                try {
                    firstFinished.await(Math.max(0, staggerMs), TimeUnit.MILLISECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                    return;
                }
                if (winner.get() == null && tryConnect(second, port, timeoutMs)) {
                    winner.compareAndSet(null, second);
                    done.countDown();
                }
            } finally {
                if (remaining.decrementAndGet() == 0) done.countDown();
            }
        }, "kege-dualstack-2");
        t2.setDaemon(true);

        t1.start();
        t2.start();
        try {
            done.await(Math.max(100L, (long) timeoutMs + Math.max(0, staggerMs) + 500L), TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        return winner.get();
    }

    static URL buildPinnedUrl(URI originalUri, InetAddress address) throws IOException {
        String rawAddress = address.getHostAddress();
        int scopeIndex = rawAddress.indexOf('%');
        if (scopeIndex >= 0) rawAddress = rawAddress.substring(0, scopeIndex);
        String hostLiteral = address instanceof Inet6Address ? "[" + rawAddress + "]" : rawAddress;
        int port = originalUri.getPort();
        String authority = port > 0 ? hostLiteral + ":" + port : hostLiteral;
        String rawPath = originalUri.getRawPath();
        String rawQuery = originalUri.getRawQuery();
        StringBuilder url = new StringBuilder();
        url.append(originalUri.getScheme()).append("://").append(authority);
        if (rawPath != null) url.append(rawPath);
        if (rawQuery != null) url.append('?').append(rawQuery);
        return new URL(url.toString());
    }

    static void configureTlsForPinnedHost(HttpsURLConnection connection, String originalHost) {
        connection.setRequestProperty("Host", originalHost);
        SSLSocketFactory baseFactory = (SSLSocketFactory) SSLSocketFactory.getDefault();
        connection.setSSLSocketFactory(new SniSocketFactory(baseFactory, originalHost));
        HostnameVerifier defaultVerifier = HttpsURLConnection.getDefaultHostnameVerifier();
        connection.setHostnameVerifier((hostname, session) -> defaultVerifier.verify(originalHost, session));
    }

    private static boolean tryConnect(InetAddress address, int port, int timeoutMs) {
        try (Socket probe = new Socket()) {
            probe.connect(new InetSocketAddress(address, port), timeoutMs);
            return true;
        } catch (IOException ignored) {
            return false;
        }
    }

    private static final class SniSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate;
        private final String originalHost;

        SniSocketFactory(SSLSocketFactory delegate, String originalHost) {
            this.delegate = delegate;
            this.originalHost = originalHost;
        }

        private Socket applySni(Socket socket) {
            if (socket instanceof SSLSocket) {
                SSLSocket ssl = (SSLSocket) socket;
                SSLParameters params = ssl.getSSLParameters();
                params.setServerNames(Collections.singletonList(new SNIHostName(originalHost)));
                ssl.setSSLParameters(params);
            }
            return socket;
        }

        @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
        @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }

        @Override
        public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
            return applySni(delegate.createSocket(s, originalHost, port, autoClose));
        }

        @Override
        public Socket createSocket(String host, int port) throws IOException {
            return applySni(delegate.createSocket(originalHost, port));
        }

        @Override
        public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
            return applySni(delegate.createSocket(originalHost, port, localHost, localPort));
        }

        @Override
        public Socket createSocket(InetAddress host, int port) throws IOException {
            return applySni(delegate.createSocket(host, port));
        }

        @Override
        public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
            return applySni(delegate.createSocket(address, port, localAddress, localPort));
        }
    }
}
