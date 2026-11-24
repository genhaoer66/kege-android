package com.kege.snut;

import android.content.Context;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** Atomic local timetable cache; it never performs a network request. */
public final class SnapshotStore {
    private final File target;

    public SnapshotStore(Context context) {
        target = new File(context.getApplicationContext().getFilesDir(), "timetable.json");
    }

    public synchronized void save(String json, String updatedAt) throws Exception {
        JSONObject snapshot = new JSONObject(json);
        snapshot.put("updatedAt", updatedAt == null ? JSONObject.NULL : updatedAt);
        snapshot.put("stale", false);
        File temporary = new File(target.getParentFile(), target.getName() + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temporary)) {
            output.write(snapshot.toString().getBytes(StandardCharsets.UTF_8));
            output.getFD().sync();
        }
        try {
            Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (Exception failure) {
            temporary.delete();
            throw failure;
        }
    }

    public synchronized String load() throws Exception {
        if (!target.isFile()) return null;
        byte[] data = new byte[(int) target.length()];
        try (FileInputStream input = new FileInputStream(target)) {
            int offset = 0;
            while (offset < data.length) {
                int count = input.read(data, offset, data.length - offset);
                if (count < 0) throw new IllegalStateException("cache truncated");
                offset += count;
            }
        }
        JSONObject snapshot = new JSONObject(new String(data, StandardCharsets.UTF_8));
        snapshot.put("stale", true);
        return snapshot.toString();
    }

    public synchronized void clear() {
        if (target.exists() && !target.delete()) throw new IllegalStateException("cache delete failed");
    }
}
