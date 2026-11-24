// Synthetic schedule: regular lessons appear in weeks 1 and 3 only.
// The fixture labels week 2 as practice; the timetable itself cannot reveal why it is empty.
var unitCount = 8;
var teachers = [];
var activity = new TaskActivity(actTeacherId.join(','), actTeacherName.join(','),
 "sample-gap", "示例课程"+periodInfo+"(A)", "", "", "01010");
index = 4*unitCount+7;
