(function () {
"use strict";

const MAX_TEACHING_UNITS = 10;

function extractTaskActivityArgs(source, openParenEnd) {
  let i = openParenEnd;
  let parenDepth = 1;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  const args = [];
  let current = "";

  while (i < source.length && parenDepth > 0) {
    const ch = source[i];
    if (escaped) {
      current += ch;
      escaped = false;
    } else if (ch === "\\") {
      current += ch;
      escaped = true;
    } else if (inSingle) {
      current += ch;
      if (ch === "'") inSingle = false;
    } else if (inDouble) {
      current += ch;
      if (ch === '"') inDouble = false;
    } else if (ch === "'") {
      inSingle = true;
      current += ch;
    } else if (ch === '"') {
      inDouble = true;
      current += ch;
    } else if (ch === "(") {
      parenDepth += 1;
      current += ch;
    } else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        args.push(current.trim());
        return args.length >= 7 ? {args, endIndex: i + 1} : null;
      }
      current += ch;
    } else if (ch === "," && parenDepth === 1) {
      args.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
    i += 1;
  }
  return null;
}

function unescapeQuoted(quoted) {
  const inner = quoted.slice(1, -1);
  let out = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "\\" && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else out += next;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function splitPlusTokens(expr) {
  const parts = [];
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let current = "";
  const pushPart = (raw) => {
    const t = raw.trim();
    if (!t) return;
    if ((t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
        (t.startsWith("'") && t.endsWith("'") && t.length >= 2)) {
      parts.push({kind: "string", value: unescapeQuoted(t)});
    } else {
      parts.push({kind: "ident", value: t});
    }
  };
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (escaped) {
      current += ch;
      escaped = false;
    } else if (ch === "\\") {
      current += ch;
      escaped = true;
    } else if (inSingle) {
      current += ch;
      if (ch === "'") inSingle = false;
    } else if (inDouble) {
      current += ch;
      if (ch === '"') inDouble = false;
    } else if (ch === "'") {
      inSingle = true;
      current += ch;
    } else if (ch === '"') {
      inDouble = true;
      current += ch;
    } else if (ch === "+") {
      pushPart(current);
      current = "";
    } else {
      current += ch;
    }
  }
  pushPart(current);
  return parts;
}

function extractCourseName(expr) {
  const tokens = splitPlusTokens(expr);
  const identIdx = tokens.findIndex((t) => t.kind !== "string");
  const head = identIdx >= 0 ? tokens.slice(0, identIdx) : tokens;
  return head.filter((t) => t.kind === "string").map((t) => t.value).join("").trim();
}

function extractRoomName(expr) {
  return splitPlusTokens(expr)
    .filter((t) => t.kind === "string")
    .map((t) => t.value)
    .join("")
    .trim();
}

function extractTeachers(expr, blockTeachers) {
  const tokens = splitPlusTokens(expr);
  if (tokens.length > 0 && tokens.every((t) => t.kind === "string")) {
    return tokens.map((t) => t.value).join("")
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .join("\u3001");
  }
  return blockTeachers.join("\u3001");
}

function extractWeeks(expr) {
  const tokens = splitPlusTokens(expr);
  if (tokens.length !== 1 || tokens[0].kind !== "string") return [];
  const bits = tokens[0].value;
  if (!/^[01]+$/.test(bits)) return [];
  const weeks = [];
  for (let i = 1; i < bits.length; i += 1) {
    if (bits[i] === "1") weeks.push(i);
  }
  return weeks;
}

function splitContiguousRuns(units) {
  const sorted = Array.from(new Set(units)).sort((a, b) => a - b);
  if (!sorted.length) return [];
  const runs = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = runs[runs.length - 1];
    if (sorted[i] === prev[prev.length - 1] + 1) {
      prev.push(sorted[i]);
    } else {
      runs.push([sorted[i]]);
    }
  }
  return runs;
}

function parseBlockTeachers(block) {
  const list = /var\s+teachers\s*=\s*\[([\s\S]*?)\]\s*;/.exec(block);
  if (!list) return [];
  const namePattern = /name\s*:\s*(?:"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)')/g;
  const names = [];
  let match;
  while ((match = namePattern.exec(list[1]))) {
    const raw = match[1] !== undefined ? '"' + match[1] + '"' : "'" + match[2] + "'";
    const text = unescapeQuoted(raw);
    if (text) names.push(text);
  }
  return names;
}

function parseTimetable(source) {
  const declaredUnitCount = /var\s+unitCount\s*=\s*(\d+)\s*;/.exec(source);
  // Source schedule rows include daily routine; only the first ten lesson units are courses.
  const unitCount = declaredUnitCount ? Math.min(Number(declaredUnitCount[1]), MAX_TEACHING_UNITS) : MAX_TEACHING_UNITS;
  const records = new Map();
  // Read the timetable as text. Never evaluate the server response as code.
  source.split(/(?=var\s+teachers\s*=)/).forEach(function (block) {
    const blockTeachers = parseBlockTeachers(block);
    const activityStarts = [];
    const marker = /\bnew\s+TaskActivity\s*\(/g;
    let m;
    while ((m = marker.exec(block))) {
      activityStarts.push({start: m.index, openEnd: m.index + m[0].length});
    }
    for (let idx = 0; idx < activityStarts.length; idx += 1) {
      const parsed = extractTaskActivityArgs(block, activityStarts[idx].openEnd);
      if (!parsed) continue;
      const name = extractCourseName(parsed.args[3]);
      if (!name) continue;
      const weeks = extractWeeks(parsed.args[6]);
      if (!weeks.length) continue;
      const teachers = extractTeachers(parsed.args[1], blockTeachers);
      const room = extractRoomName(parsed.args[5]);
      const nextStart = idx + 1 < activityStarts.length ? activityStarts[idx + 1].start : block.length;
      const slotChunk = block.slice(parsed.endIndex, nextStart);

      const times = new Map();
      const indexPattern = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)\s*;?/g;
      while ((m = indexPattern.exec(slotChunk))) {
        const day = Number(m[1]);
        const unit = Number(m[2]);
        if (unit >= 0 && unit < unitCount) {
          if (!times.has(day)) times.set(day, []);
          times.get(day).push(unit);
        }
      }
      times.forEach(function (units, day) {
        splitContiguousRuns(units).forEach(function (run) {
          const course = {
            name, teachers, room, day, units: run, weeks: weeks.slice()
          };
          const key = JSON.stringify([course.name, course.teachers, course.room, day, run]);
          const previous = records.get(key);
          if (previous) {
            previous.weeks = Array.from(new Set(previous.weeks.concat(weeks))).sort(function (a, b) { return a - b; });
          } else {
            records.set(key, course);
          }
        });
      });
    }
  });
  return {unit_count: unitCount, courses: Array.from(records.values())};
}

if (typeof module !== "undefined") module.exports = parseTimetable;
else globalThis.parseTimetable = parseTimetable;
}());
