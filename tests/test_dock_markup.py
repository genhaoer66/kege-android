"""The shared shell exposes only available primary destinations by default."""
from html.parser import HTMLParser
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class NavigationMarkup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_nav = False
        self.buttons = []
        self.pages = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "nav":
            self.in_nav = attrs.get("aria-label") == "主导航"
        elif tag == "button" and self.in_nav:
            self.buttons.append(attrs)
        elif tag == "main" and "id" in attrs:
            self.pages[attrs["id"]] = attrs

    def handle_endtag(self, tag):
        if tag == "nav":
            self.in_nav = False


class DockMarkupTest(unittest.TestCase):
    def test_primary_order_targets_and_initial_state(self):
        for entry, hidden in (("web/index.html", ["exam-entry", "grade-entry"]),
                              ("web/native/direct_login.html", [])):
            with self.subTest(entry=entry):
                self.check_dock(entry, hidden)

    def check_dock(self, entry, hidden):
        nav = NavigationMarkup()
        nav.feed((ROOT / entry).read_text(encoding="utf-8"))
        self.assertEqual([b["id"] for b in nav.buttons],
                         ["course-entry", "exam-entry", "grade-entry", "settings-entry"])
        self.assertEqual([b["aria-controls"] for b in nav.buttons],
                         ["course-layout", "exam-page", "grade-page", "settings-page"])
        self.assertEqual([b["id"] for b in nav.buttons if b.get("aria-current") == "page"], ["course-entry"])
        self.assertEqual([b["id"] for b in nav.buttons if "hidden" in b], hidden)
        self.assertEqual([p for p in (b["aria-controls"] for b in nav.buttons) if "hidden" not in nav.pages[p]],
                         ["course-layout"])
