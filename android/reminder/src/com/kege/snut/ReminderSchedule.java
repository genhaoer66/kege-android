package com.kege.snut;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.TreeSet;

/** Pure calculation shared by the Android scheduler and the host-side regression. */
final class ReminderSchedule {
    static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    static final int DEFAULT_LEAD = 15;
    static final int MAX_LEAD = 120;
    static final int MAX_WEEK = 99;
    static final int TEACHING_UNITS = 10;

    static final class Course {
        final String name, room;
        final int day;
        final int[] units, weeks;

        Course(String name, String room, int day, int[] units, int[] weeks) {
            this.name = name;
            this.room = room;
            this.day = day;
            this.units = units;
            this.weeks = weeks;
        }
    }

    static final class Next {
        final long at, classAt;
        final List<Course> courses;

        Next(long at, long classAt, List<Course> courses) {
            this.at = at;
            this.classAt = classAt;
            this.courses = Collections.unmodifiableList(courses);
        }
    }

    static Next next(LocalDate firstMonday, LocalTime[] starts, List<Course> courses,
                     int leadMinutes, long after) {
        if (firstMonday == null || firstMonday.getDayOfWeek() != DayOfWeek.MONDAY ||
                starts == null || starts.length != TEACHING_UNITS ||
                leadMinutes < 1 || leadMinutes > MAX_LEAD) return null;
        long lead = leadMinutes * 60_000L;
        LocalDate afterClassDate = Instant.ofEpochMilli(after + lead).atZone(ZONE).toLocalDate();
        long earliestWeek = Math.max(1, Math.floorDiv(ChronoUnit.DAYS.between(firstMonday, afterClassDate), 7) + 1);
        if (earliestWeek > MAX_WEEK) return null;
        long best = Long.MAX_VALUE;
        long classAt = 0;
        List<Course> matching = new ArrayList<>();
        for (Course course : courses) {
            if (course.day < 0 || course.day > 6 || course.name.isEmpty()) continue;
            TreeSet<LocalTime> classStarts = new TreeSet<>();
            for (int unit : course.units) {
                if (unit >= 0 && unit < starts.length && starts[unit] != null) classStarts.add(starts[unit]);
            }
            // A source record can cover separated teaching blocks on one day. Each confirmed
            // big period is an occurrence, but its two teaching units map to a single time.
            for (LocalTime start : classStarts) {
                int nearestWeek = MAX_WEEK + 1;
                long nextEvent = 0;
                for (int week : course.weeks) {
                    if (week < earliestWeek || week > MAX_WEEK || week >= nearestWeek) continue;
                    LocalDate date = firstMonday.plusWeeks(week - 1L).plusDays(course.day);
                    long event = date.atTime(start).atZone(ZONE).toInstant().toEpochMilli();
                    if (event - lead <= after) continue;
                    nearestWeek = week;
                    nextEvent = event;
                }
                long at = nextEvent - lead;
                if (nearestWeek > MAX_WEEK || at > best) continue;
                if (at < best) {
                    matching.clear();
                    best = at;
                    classAt = nextEvent;
                }
                if (!matching.contains(course)) matching.add(course);
            }
        }
        return matching.isEmpty() ? null : new Next(best, classAt, matching);
    }

    private ReminderSchedule() {}
}
