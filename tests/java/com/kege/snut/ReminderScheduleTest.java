package com.kege.snut;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public final class ReminderScheduleTest {
    private static final LocalDate MONDAY = LocalDate.parse("2026-11-23");
    private static final LocalTime[] SOUTH = times("08:00", "10:10", "14:30", "16:30", "19:30");
    private static final LocalTime[] NORTH = times("08:00", "10:10", "14:00", "16:00", "19:00");

    public static void main(String[] args) {
        ReminderSchedule.Course drawing = new ReminderSchedule.Course("Drawing fixture", "Room A", 0,
                new int[]{0, 1}, new int[]{0, 1, 3, 3, 4});
        List<ReminderSchedule.Course> only = Collections.singletonList(drawing);
        ReminderSchedule.Next first = ReminderSchedule.next(MONDAY, SOUTH, only, 15, ms("2026-11-22T23:00"));
        expect(first.at == ms("2026-11-23T07:45"), "week 1 reminder");
        expect(first.classAt == ms("2026-11-23T08:00"), "week 1 start");
        ReminderSchedule.Next third = ReminderSchedule.next(MONDAY, SOUTH, only, 15, first.at);
        expect(third.at == ms("2026-12-07T07:45"), "week 3 reminder skips empty week");
        expect(third.courses.size() == 1, "duplicate week and paired units do not create duplicates");
        expect(ReminderSchedule.next(MONDAY, SOUTH, only, 15, third.at).at == ms("2026-12-14T07:45"), "week 4 reminder");
        expect(ReminderSchedule.next(MONDAY, SOUTH, only, 15, ms("2026-12-14T07:45")) == null, "no past reminders");
        expect(ReminderSchedule.next(MONDAY.plusDays(1), SOUTH, only, 15, 0) == null, "reject non-Monday");
        expect(ReminderSchedule.next(MONDAY, SOUTH, only, 0, 0) == null, "require valid lead");
        expect(ReminderSchedule.next(MONDAY, SOUTH, only, 121, 0) == null, "bound lead");
        expect(ReminderSchedule.next(MONDAY, SOUTH, only, 120, 0).at == ms("2026-11-23T06:00"), "custom lead");

        ReminderSchedule.Course saturday = new ReminderSchedule.Course("Saturday fixture", "Room B", 5,
                new int[]{7, 6}, new int[]{2});
        ReminderSchedule.Course simultaneous = new ReminderSchedule.Course("Parallel fixture", "Room C", 5,
                new int[]{6}, new int[]{2});
        ReminderSchedule.Course routine = new ReminderSchedule.Course("Non-teaching fixture", "", 0,
                new int[]{10}, new int[]{1});
        List<ReminderSchedule.Course> weekend = Arrays.asList(saturday, simultaneous, routine);
        ReminderSchedule.Next south = ReminderSchedule.next(MONDAY, SOUTH, weekend, 10, 0);
        ReminderSchedule.Next north = ReminderSchedule.next(MONDAY, NORTH, weekend, 10, 0);
        expect(south.at == ms("2026-12-05T16:20"), "south Saturday and exclusion of daily routine");
        expect(north.at == ms("2026-12-05T15:50"), "north Saturday and campus offset");
        expect(south.courses.size() == 2, "simultaneous classes are not lost");
        expect(north.classAt - north.at == 600_000, "lead applies to displayed class time");
        ReminderSchedule.Course split = new ReminderSchedule.Course("Split fixture", "Room D", 0,
                new int[]{0, 1, 6, 7}, new int[]{1});
        expect(ReminderSchedule.next(MONDAY, SOUTH, Collections.singletonList(split), 15,
                first.at).at == ms("2026-11-23T16:15"), "separated teaching blocks each get a reminder");
        expect(ReminderSchedule.ZONE.getId().equals("Asia/Shanghai"), "school's time zone does not follow host");
    }

    private static LocalTime[] times(String... periods) {
        LocalTime[] result = new LocalTime[10];
        for (int i = 0; i < periods.length; i++) result[2 * i] = result[2 * i + 1] = LocalTime.parse(periods[i]);
        return result;
    }

    private static long ms(String iso) {
        return ZonedDateTime.parse(iso + ":00+08:00[Asia/Shanghai]").toInstant().toEpochMilli();
    }

    private static void expect(boolean value, String reason) {
        if (!value) throw new AssertionError(reason);
    }
}
