package com.kege.snut;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;

/** Atomic local timetable cache split by the semester ID present in each synchronized snapshot. */
public final class SnapshotStore {
    private final File directory;

    public SnapshotStore(Context context) {
        this(context, "timetables");
    }

    SnapshotStore(Context context, String directoryName) {
        directory = new File(context.getApplicationContext().getFilesDir(), directoryName);
    }

    private File fileFor(String semesterId) throws Exception {
        if (semesterId == null || semesterId.trim().isEmpty()) throw new IllegalArgumentException("semester ID required");
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(semesterId.getBytes(StandardCharsets.UTF_8));
        StringBuilder name = new StringBuilder();
        for (byte value : digest) name.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
        return new File(directory, name + ".json");
    }

    public synchronized void save(String semesterId, String json, String updatedAt) throws Exception {
        JSONObject snapshot = new JSONObject(json);
        snapshot.put("semesterId", semesterId);
        snapshot.put("updatedAt", updatedAt == null ? JSONObject.NULL : updatedAt);
        snapshot.put("stale", false);
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IllegalStateException("cache directory create failed");
        File target = fileFor(semesterId);
        File temporary = new File(directory, target.getName() + ".tmp");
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

    public synchronized String load(String semesterId) throws Exception {
        File target = fileFor(semesterId);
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
        if (!semesterId.equals(snapshot.optString("semesterId", ""))) return null;
        snapshot.put("stale", true);
        return snapshot.toString();
    }

    public synchronized String listSemesters() throws Exception {
        JSONArray result = new JSONArray();
        if (!directory.isDirectory()) return result.toString();
        File[] files = directory.listFiles((dir, name) -> name.endsWith(".json"));
        if (files == null) return result.toString();
        ArrayList<JSONObject> values = new ArrayList<>();
        for (File file : files) {
            try (FileInputStream input = new FileInputStream(file)) {
                byte[] data = new byte[(int) file.length()];
                int offset = 0;
                while (offset < data.length) {
                    int count = input.read(data, offset, data.length - offset);
                    if (count < 0) throw new IllegalStateException("cache truncated");
                    offset += count;
                }
                JSONObject snapshot = new JSONObject(new String(data, StandardCharsets.UTF_8));
                String id = snapshot.optString("semesterId", "");
                if (!id.isEmpty()) {
                    JSONObject entry = new JSONObject();
                    entry.put("id", id);
                    String label = snapshot.optString("semesterLabel", id);
                    entry.put("label", label.trim().isEmpty() ? id : label.trim());
                    values.add(entry);
                }
            } catch (Exception ignored) { /* 不把损坏条目加入列表，查询时也不会覆盖其他学期。 */ }
        }
        values.sort(Comparator.comparing(value -> value.optString("id")));
        for (JSONObject value : values) result.put(value);
        return result.toString();
    }

    public synchronized void clear() {
        if (!directory.exists()) return;
        File[] files = directory.listFiles();
        if (files != null) for (File file : files) if (file.isFile() && !file.delete()) {
            throw new IllegalStateException("cache delete failed");
        }
        if (!directory.delete()) throw new IllegalStateException("cache directory delete failed");
    }
}
