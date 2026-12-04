package com.kege.snut;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;

public final class DirectDualStackTest {
    private static void check(boolean cond, String message) {
        if (!cond) throw new AssertionError(message);
    }

    public static void main(String[] args) throws Exception {
        URI sampleUri = new URI("https://auth.example.invalid/authserver/login?service=http%3A%2F%2Fjwgl.example.invalid%2Feams%2FssoLogin.action");
        URL v4Url = DirectDualStack.buildPinnedUrl(sampleUri, InetAddress.getByName("127.0.0.1"));
        check("https://127.0.0.1/authserver/login?service=http%3A%2F%2Fjwgl.example.invalid%2Feams%2FssoLogin.action".equals(v4Url.toString()),
                "IPv4 pinned URL mismatch: " + v4Url);

        URL v6Url = DirectDualStack.buildPinnedUrl(new URI("https://auth.example.invalid:8443/authserver/login"), InetAddress.getByName("::1"));
        check(v6Url.toString().startsWith("https://[0:0:0:0:0:0:0:1]:8443/authserver/login")
                || v6Url.toString().startsWith("https://[::1]:8443/authserver/login"),
                "IPv6 pinned URL mismatch: " + v6Url);

        InetAddress loopbackV4 = InetAddress.getByName("127.0.0.1");
        InetAddress loopbackV6 = InetAddress.getByName("::1");
        try (ServerSocket listener = new ServerSocket(0, 4, loopbackV4)) {
            int port = listener.getLocalPort();
            Thread acceptor = new Thread(() -> {
                try (Socket accepted = listener.accept()) {
                    // Accepted probe connection cleanly.
                } catch (IOException ignored) {
                }
            });
            acceptor.setDaemon(true);
            acceptor.start();

            long t0 = System.nanoTime();
            InetAddress winner = DirectDualStack.raceAddresses(loopbackV6, loopbackV4, port, 150, 2000);
            long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
            check(loopbackV4.equals(winner), "expected 127.0.0.1 to win race, got: " + winner);
            check(elapsedMs < 1500L, "race should finish quickly on fast fallback, took " + elapsedMs + "ms");
        }

        DirectDualStack.invalidate("auth.example.invalid");
        System.out.println("PASS DirectDualStackTest");
    }
}
