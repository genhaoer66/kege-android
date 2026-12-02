"""Run the Python and JavaScript offline checks from a single entry point."""
from pathlib import Path
import os
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]


def _check_saved_real_sample():
    """对已存在的脱敏真实样本做离线对照，绝不触发网络探针。"""
    fixture = ROOT / "contract" / "fixtures" / "real_sanitized.js"
    if not fixture.is_file():
        print("跳过真实课表 Python/JS 对照：尚无脱敏样本", flush=True)
        return

    # 延迟导入，保证没有真实样本时普通离线检查仍保持最小依赖。
    from scripts.real_probe import compare_sanitized_sample

    result = compare_sanitized_sample(fixture, emit=True)
    if result is not True:
        raise SystemExit("真实脱敏样本 Python/JS 对照失败")


def main():
    environment = dict(os.environ, PYTHON=sys.executable)
    commands = (
        [sys.executable, "scripts/generate_golden.py", "--check"],
        [sys.executable, "scripts/check_periods.py"],
        [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"],
        ["node", "--check", "web/app.js"],
        ["node", "--check", "web/native/direct_app.js"],
        ["node", "--check", "web/native/direct_api.js"],
        ["node", "--check", "web/data/periods.js"],
        ["node", "--check", "web/data/timetable.js"],
        ["node", "--check", "web/data/calendar_export.js"],
        ["node", "--check", "web/native/local_bridge_client.js"],
        ["node", "--check", "web/native/parse_html_table.js"],
        ["node", "--check", "web/native/parse_exams.js"],
        ["node", "--check", "web/native/parse_grades.js"],
        ["node", "--check", "web/native/parse_profile.js"],
        ["node", "--check", "web/native/exam_query_mock.js"],
        ["node", "--check", "web/native/grade_query_mock.js"],
        ["node", "--check", "web/data/exams.js"],
        ["node", "--check", "web/data/grades.js"],
        ["node", "--test", "tests/timetable.test.js", "tests/crypto.test.js", "tests/session.test.js", "tests/direct_session.test.js", "tests/direct_api.test.js", "tests/theme_tokens.test.js", "tests/api.test.js", "tests/vps_api.test.js", "tests/api_frontend_contract.test.js", "tests/bridge.test.js", "tests/runtime.test.js", "tests/android_store.test.js", "tests/session_restore.test.js", "tests/periods.test.js", "tests/timetable_data.test.js", "tests/local_bridge_client.test.js", "tests/calendar_export.test.js", "tests/exams.test.js", "tests/grades.test.js", "tests/profile.test.js", "tests/exam_queries.test.js", "tests/exam_sync_mock.test.js", "tests/grade_query_mock.test.js", "tests/about_config.test.js", "proto/aes_vectors.test.js"],
    )
    for command in commands:
        print("+ " + subprocess.list2cmdline(command), flush=True)
        subprocess.run(command, cwd=str(ROOT), env=environment, check=True)
        if command[:3] == [sys.executable, "scripts/generate_golden.py", "--check"]:
            _check_saved_real_sample()


if __name__ == "__main__":
    main()
