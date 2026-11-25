(function () {
"use strict";

const MAX_TEACHING_UNITS = 10;

function parseTimetable(source) {
  const declaredUnitCount = /var\s+unitCount\s*=\s*(\d+)\s*;/.exec(source);
  // Source schedule rows include daily routine; only the first ten lesson units are courses.
  const unitCount = declaredUnitCount ? Math.min(Number(declaredUnitCount[1]), MAX_TEACHING_UNITS) : MAX_TEACHING_UNITS;
  const records = new Map();
  // Read the timetable as text. Never evaluate the server response as code.
  source.split(/(?=var\s+teachers\s*=)/).forEach(function (block) {
    const activity = /actTeacherName\.join\(','\),\s*"[^"]*",\s*"([^"]*)"\s*\+\s*periodInfo\s*\+\s*"[^"]*",\s*"[^"]*",\s*"([^"]*)",\s*"([01]+)"/.exec(block);
    if (!activity || !activity[1].trim()) return;
    const weeks = [];
    for (let i = 1; i < activity[3].length; i++) {
      if (activity[3][i] === "1") weeks.push(i);
    }
    if (!weeks.length) return;

    const list = /var\s+teachers\s*=\s*\[([\s\S]*?)\]\s*;/.exec(block);
    const namePattern = /name\s*:\s*"([^"]*)"/g;
    const names = [];
    let match;
    while (list && (match = namePattern.exec(list[1]))) {
      if (match[1]) names.push(match[1]);
    }

    const times = new Map();
    const indexPattern = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)\s*;/g;
    while ((match = indexPattern.exec(block))) {
      const day = Number(match[1]);
      const unit = Number(match[2]);
      if (unit >= 0 && unit < unitCount) {
        if (!times.has(day)) times.set(day, []);
        times.get(day).push(unit);
      }
    }
    times.forEach(function (units, day) {
      units.sort(function (a, b) { return a - b; });
      const course = {
        name: activity[1].trim(), teachers: names.join("\u3001"), room: activity[2].trim(),
        day: day, units: units, weeks: weeks.slice()
      };
      const key = JSON.stringify([course.name, course.teachers, course.room, day, units]);
      const previous = records.get(key);
      if (previous) {
        previous.weeks = Array.from(new Set(previous.weeks.concat(weeks))).sort(function (a, b) { return a - b; });
      } else {
        records.set(key, course);
      }
    });
  });
  return {unit_count: unitCount, courses: Array.from(records.values())};
}

if (typeof module !== "undefined") module.exports = parseTimetable;
else globalThis.parseTimetable = parseTimetable;
}());
