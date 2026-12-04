package com.kege.snut;

import java.net.HttpCookie;
import java.net.URI;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

public class DirectCookieJarTest {
    private static final class MemoryVault implements DirectCookieJar.Vault {
        String data = "";
        int writes = 0;
        int clears = 0;
        boolean failClear = false;

        @Override public String read() { return data; }
        @Override public void write(String payload) { writes++; data = payload; }
        @Override public void clear() throws Exception {
            clears++;
            if (failClear) throw new IllegalStateException("clear failure");
            data = "";
        }
    }

    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    public static void main(String[] args) throws Exception {
        AtomicLong clock = new AtomicLong(1_000_000L);
        MemoryVault authVault = new MemoryVault();
        MemoryVault eamsVault = new MemoryVault();
        long authTtl = 7L * 24 * 60 * 60 * 1000L;
        long eamsTtl = 2L * 60 * 60 * 1000L;

        DirectCookieJar authJar = new DirectCookieJar("auth.example.invalid", true, authTtl, authVault, clock::get);
        DirectCookieJar eamsJar = new DirectCookieJar("school.example.invalid", false, eamsTtl, eamsVault, clock::get);

        // 1. Host pinning & HTTPS enforcement
        HttpCookie wideTgc = new HttpCookie("CASTGC", "ticket-1;a=b\t\n中文");
        wideTgc.setDomain(".example.invalid");
        wideTgc.setPath("/authserver");
        wideTgc.setSecure(false);
        wideTgc.setHttpOnly(true);
        authJar.add(new URI("http://auth.example.invalid/authserver/login"), wideTgc);
        check(!authJar.hasCookies(), "HTTPS jar must reject HTTP URI");

        authJar.add(new URI("https://school.example.invalid/authserver/login"), wideTgc);
        check(!authJar.hasCookies(), "Auth jar must reject wrong host");

        authJar.add(new URI("https://auth.example.invalid/authserver/login"), wideTgc);
        check(authJar.hasCookies(), "Auth jar should accept HTTPS cookie for allowedHost");
        check(authVault.writes == 0, "Should not persist before setPersistEnabled(true)");

        // Verify domain pinned & secure forced
        List<HttpCookie> gotHttps = authJar.get(new URI("https://auth.example.invalid/authserver/login"));
        check(gotHttps.size() == 1, "Should match exact path");
        check("auth.example.invalid".equals(gotHttps.get(0).getDomain()), "Domain must be pinned to allowedHost");
        check(gotHttps.get(0).getSecure(), "HTTPS jar must force secure=true");
        check(gotHttps.get(0).isHttpOnly(), "HttpOnly preserved");
        check(authJar.get(new URI("http://auth.example.invalid/authserver/login")).isEmpty(), "HTTPS jar must never serve HTTP");
        check(authJar.get(new URI("https://school.example.invalid/authserver/login")).isEmpty(), "Must not serve other host");
        check(eamsJar.get(new URI("http://school.example.invalid/eams/courseTableForStd.action")).isEmpty(), "EAMS jar stays isolated");

        // 2. Exact path matching without truncating last segment
        HttpCookie loginOnly = new HttpCookie("LOGIN_ONLY", "v1");
        loginOnly.setPath("/authserver/login");
        authJar.add(new URI("https://auth.example.invalid/authserver/login"), loginOnly);
        check(authJar.get(new URI("https://auth.example.invalid/authserver/login")).size() == 2, "Exact path match");
        check(authJar.get(new URI("https://auth.example.invalid/authserver/other")).size() == 1, "Path prefix isolation");

        // 3. Persistence toggle & round-trip with special characters
        authJar.setPersistEnabled(true);
        check(!authVault.data.isEmpty(), "setPersistEnabled(true) must flush cookies");
        DirectCookieJar reloadedAuth = new DirectCookieJar("auth.example.invalid", true, authTtl, authVault, clock::get);
        List<HttpCookie> reloadedGot = reloadedAuth.get(new URI("https://auth.example.invalid/authserver/login"));
        check(reloadedGot.size() == 2, "Reloaded auth jar should restore both cookies");
        check("ticket-1;a=b\t\n中文".equals(reloadedGot.get(0).getValue()), "Special characters and UTF-8 must round-trip");

        // Disabling persistence clears vault but retains in-memory session cookies
        authJar.setPersistEnabled(false);
        check(authVault.data.isEmpty(), "setPersistEnabled(false) must clear vault");
        check(authJar.hasCookies(), "In-memory cookies retained when persistence disabled");
        authJar.setPersistEnabled(true);
        check(!authVault.data.isEmpty(), "Re-enabling persistence flushes again");

        // 4. TTL capping & expiration
        HttpCookie longCookie = new HttpCookie("JSESSIONID", "eams-1");
        longCookie.setPath("/eams");
        longCookie.setMaxAge(30L * 24 * 3600); // exceeds eamsTtl (2h)
        eamsJar.setPersistEnabled(true);
        eamsJar.add(new URI("http://school.example.invalid/eams/homeExt.action"), longCookie);
        check(eamsJar.hasCookies(), "EAMS cookie stored");
        clock.addAndGet(eamsTtl - 1000L);
        check(eamsJar.hasCookies(), "EAMS cookie valid just before TTL cap");
        check(authJar.hasCookies(), "Auth cookie still valid after 2h");
        clock.addAndGet(1000L);
        check(!eamsJar.hasCookies(), "EAMS cookie must expire at capped TTL");
        check(eamsJar.get(new URI("http://school.example.invalid/eams/homeExt.action")).isEmpty(), "Expired EAMS cookie purged");
        check(eamsVault.data.isEmpty(), "Expired EAMS vault cleared on purge");

        // 5. Corrupted / tampered vault records fail closed
        for (String bad : new String[] {
            "only_two\tcols",
            "YQ==\tYg==\tc2Nob29sLmV4YW1wbGUuaW52YWxpZA==\tLw==\t999999999999\ttrue\tfalse\t0", // wrong host
            "YQ==\tYg==\tYXV0aC5leGFtcGxlLmludmFsaWQ=\tLw==\t" + (clock.get() + 1000L) + "\tfalse\tfalse\t0", // secure=false in https jar
            "YQ==\tYg==\tYXV0aC5leGFtcGxlLmludmFsaWQ=\tLw==\t" + (clock.get() + authTtl + 1000L) + "\ttrue\tfalse\t0", // ttl exceeds cap
            "YQ==\tYg==\tYXV0aC5leGFtcGxlLmludmFsaWQ=\tLw==\t" + (clock.get() + 1000L) + "\tnotbool\tfalse\t0"
        }) {
            MemoryVault badVault = new MemoryVault();
            badVault.data = bad;
            DirectCookieJar badJar = new DirectCookieJar("auth.example.invalid", true, authTtl, badVault, clock::get);
            check(!badJar.hasCookies(), "Tampered/corrupted vault must fail closed");
            check(badVault.data.isEmpty(), "Tampered/corrupted vault must be cleared");
        }

        // 6. clearAllSafely error reporting
        check(authJar.clearAllSafely(), "Normal clearAllSafely returns true");
        check(!authJar.hasCookies() && authVault.data.isEmpty(), "Cookies & vault cleared");
        authVault.failClear = true;
        check(!authJar.clearAllSafely(), "Failed vault clear returns false");
    }
}
