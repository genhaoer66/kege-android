"""The shared shell exposes only available primary destinations by default."""
from html.parser import HTMLParser
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class NavigationMarkup(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link",
            "meta", "param", "source", "track", "wbr"}

    def __init__(self):
        super().__init__()
        self.in_nav = False
        self.buttons = []
        self.pages = {}
        self.by_id = {}
        self.radios = []
        self.labels = []
        self.inline = []
        self.stack = []
        self.ancestors = {}
        self.text = {}
        self.ids = []
        self.returns = []
        self.drawings = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if (tag == "style" or "style" in attrs or (tag == "script" and not attrs.get("src"))
                or any(key.startswith("on") for key in attrs)):
            self.inline.append(tag)
        parents = [element_id for _, element_id in self.stack if element_id]
        element_id = attrs.get("id")
        if element_id:
            self.by_id[element_id] = (tag, attrs)
            self.ancestors[element_id] = parents
            self.text[element_id] = ""
            self.ids.append(element_id)
        if "data-settings-back" in attrs:
            self.returns.append((tag, attrs, parents))
        if "drawing-title" in attrs.get("class", "").split():
            self.drawings.append(parents)
        if tag not in self.VOID:
            self.stack.append((tag, element_id))
        if tag == "button" and attrs.get("role") == "radio":
            self.radios.append(attrs)
        if tag == "label":
            self.labels.append(attrs)
        if tag == "nav":
            self.in_nav = attrs.get("aria-label") == "主导航"
        elif tag == "button" and self.in_nav:
            self.buttons.append(attrs)
        elif tag == "main" and "id" in attrs:
            self.pages[attrs["id"]] = attrs

    def handle_endtag(self, tag):
        if tag == "nav":
            self.in_nav = False
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        for _, element_id in self.stack:
            if element_id:
                self.text[element_id] += data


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

    def test_theme_options_and_estimate_are_shared(self):
        for entry in ("web/index.html", "web/native/direct_login.html"):
            with self.subTest(entry=entry):
                markup = NavigationMarkup()
                markup.feed((ROOT / entry).read_text(encoding="utf-8"))
                self.assertNotIn("theme-select", markup.by_id)
                options = markup.by_id["theme-options"][1]
                self.assertEqual((options["role"], options["aria-label"]), ("radiogroup", "界面风格"))
                theme_radios = [b for b in markup.radios if "data-theme" in b]
                scheme_radios = [b for b in markup.radios if "data-scheme" in b]
                self.assertEqual([b["data-theme"] for b in theme_radios],
                                 ["colorgrid", "drafting", "timetable", "claude", "codex", "deepseek", "matcha", "bauhaus"])
                self.assertEqual([(b["aria-checked"], b["tabindex"]) for b in theme_radios],
                                 [("true", "0")] + [("false", "-1")] * 7)
                scheme_options = markup.by_id["scheme-options"][1]
                self.assertEqual((scheme_options["role"], scheme_options["aria-label"]), ("radiogroup", "明暗模式"))
                self.assertEqual([b["data-scheme"] for b in scheme_radios],
                                 ["system", "light", "dark"])
                self.assertEqual([(b["aria-checked"], b["tabindex"]) for b in scheme_radios],
                                 [("true", "0"), ("false", "-1"), ("false", "-1")])
                self.assertIn("course-menu", markup.ancestors["semester-estimate"])
                self.assertIn("hidden", markup.by_id["semester-estimate"][1])
                self.assertIn("hidden", markup.by_id["semester-adjustments"][1])
                self.assertIn("hidden", markup.by_id["stale-sync-banner"][1])

    def test_direct_login_disclosures_and_progress_default_to_hidden(self):
        markup = NavigationMarkup()
        markup.feed((ROOT / "web/native/direct_login.html").read_text(encoding="utf-8"))
        self.assertEqual(markup.inline, [])
        for key in ("challenge", "cancel", "login-back", "sync-diagnostic", "login-diagnostic-slot",
                    "sync-status", "sync-progress", "risk-details"):
            self.assertIn("hidden", markup.by_id[key][1], key)
        tag, risk = markup.by_id["risk-toggle"]
        self.assertEqual((tag, risk["aria-expanded"], risk["aria-controls"]), ("button", "false", "risk-details"))
        self.assertEqual(markup.by_id["remember"][1]["type"], "checkbox")
        self.assertIn("remember", [label.get("for") for label in markup.labels])
        progress = markup.by_id["sync-progress"][1]
        self.assertEqual([progress[key] for key in ("role", "aria-valuemin", "aria-valuemax", "aria-valuenow")],
                         ["progressbar", "0", "3", "0"])

    def test_settings_overview_and_four_subpages_are_shared(self):
        groups = (
            ("account", "account-settings", "账号与同步", "重新登录、退出登录并清除"),
            ("appearance", "appearance-settings", "外观", "色块日历 · 跟随系统"),
            ("about", "about-settings", "关于与隐私", "应用信息与隐私说明"),
            ("diagnostic", "diagnostic-settings", "脱敏诊断", "查看同步阶段与结果"),
        )
        for entry in ("web/index.html", "web/native/direct_login.html"):
            with self.subTest(entry=entry):
                markup = NavigationMarkup()
                markup.feed((ROOT / entry).read_text(encoding="utf-8"))
                self.assertEqual(markup.inline, [])
                self.assertCountEqual(markup.ids, set(markup.ids))
                self.assertEqual([key for key, (_, attrs) in markup.by_id.items() if "data-settings-target" in attrs],
                                 [f"settings-row-{key}" for key, *_ in groups])
                self.assertNotIn("hidden", markup.by_id["settings-overview"][1])
                self.assertEqual(markup.drawings, [["app", "settings-page", "settings-overview"]])
                self.assertEqual(markup.ancestors["drawing-date"], markup.ancestors["drawing-term"])
                self.assertIn("settings-overview", markup.ancestors["drawing-date"])
                self.assertEqual(len(markup.returns), len(groups))
                for (key, panel, title, subtitle), (back_tag, back, parents) in zip(groups, markup.returns):
                    row = f"settings-row-{key}"
                    row_tag, row_attrs = markup.by_id[row]
                    self.assertEqual((row_tag, row_attrs["type"], row_attrs["data-settings-target"],
                                      row_attrs["aria-controls"]), ("button", "button", panel, panel))
                    self.assertNotIn("aria-expanded", row_attrs)
                    self.assertIn("settings-overview", markup.ancestors[row])
                    self.assertEqual(markup.text[row], title + subtitle + "›")
                    panel_attrs = markup.by_id[panel][1]
                    title_id = f"settings-{key}-title"
                    self.assertEqual((panel_attrs["role"], panel_attrs["aria-labelledby"]), ("region", title_id))
                    self.assertIn("hidden", panel_attrs)
                    self.assertEqual(markup.ancestors[panel][-1], "settings-page")
                    self.assertEqual((back_tag, back["type"], back["aria-label"], parents[-1]),
                                     ("button", "button", "返回我的", panel))
                    self.assertEqual((markup.by_id[title_id][1]["tabindex"], markup.text[title_id]), ("-1", title))
                    self.assertIn(panel, markup.ancestors[title_id])
                for key in ("relogin", "logout-button", "app-sync-status"):
                    self.assertIn("account-settings", markup.ancestors[key])
                self.assertIn("appearance-settings", markup.ancestors["theme-options"])
                self.assertIn("appearance-settings", markup.ancestors["scheme-options"])
                self.assertIn("about-settings", markup.ancestors["privacy-summary"])
                self.assertIn("hidden", markup.by_id["settings-item-diagnostic"][1])
                self.assertIn("settings-overview", markup.ancestors["settings-item-diagnostic"])
                self.assertIn("settings-item-diagnostic", markup.ancestors["settings-row-diagnostic"])
                if entry.endswith("direct_login.html"):
                    self.assertIn("diagnostic-settings", markup.ancestors["settings-diagnostic-slot"])
                    self.assertIn("settings-diagnostic-slot", markup.ancestors["sync-diagnostic"])
                    self.assertIn("readonly", markup.by_id["sync-diagnostic"][1])
                    self.assertIn("login", markup.ancestors["login-diagnostic-slot"])
                else:
                    self.assertIn("account-settings", markup.ancestors["profile-preview"])
                    self.assertIn("about-settings", markup.ancestors["about-preview"])

    def test_direct_sync_actions_are_topbar_menu_items_but_selectors_and_status_stay_in_page(self):
        direct = NavigationMarkup()
        direct.feed((ROOT / "web/native/direct_login.html").read_text(encoding="utf-8"))
        offline = NavigationMarkup()
        offline.feed((ROOT / "web/index.html").read_text(encoding="utf-8"))
        for markup in (direct, offline):
            more = markup.by_id["more-options"][1]
            self.assertEqual([more[key] for key in ("aria-label", "aria-haspopup", "aria-controls", "aria-expanded")],
                             ["更多选项", "menu", "course-menu", "false"])
        for page, sync in (("exam", "sync-exams"), ("grade", "sync-grades")):
            with self.subTest(page=page):
                menu_id = f"{page}-menu"
                attrs = direct.by_id[menu_id][1]
                self.assertEqual((attrs["role"], attrs["tabindex"]), ("menu", "-1"))
                self.assertIn("hidden", attrs)
                self.assertEqual(direct.ancestors[menu_id][-1], "course-options")
                for key, label in ((sync, "同步所选学期"), (f"{page}-terms", "获取往期学期")):
                    tag, attrs = direct.by_id[key]
                    self.assertEqual((tag, attrs["type"], attrs["role"], attrs["tabindex"], direct.text[key]),
                                     ("button", "button", "menuitem", "-1", label))
                    self.assertEqual(direct.ancestors[key][-1], menu_id)
                    self.assertNotIn(key, offline.by_id)
                self.assertNotIn(menu_id, offline.by_id)
                picker, status = f"{page}-picker", f"{page}-round-status"
                self.assertEqual(direct.by_id[picker][0], "select")
                self.assertEqual(direct.by_id[status][1]["role"], "status")
                for key in (picker, status):
                    self.assertIn(f"{page}-page", direct.ancestors[key])
        self.assertIn("grade-page", direct.ancestors["grade-freshness"])
        self.assertIn("exam-page", direct.ancestors["exam-history-btn"])
        self.assertNotIn("exam-history-btn", offline.by_id)

    def test_sync_button_is_in_today_header_not_course_menu(self):
        for entry in ("web/index.html", "web/native/direct_login.html"):
            with self.subTest(entry=entry):
                markup = NavigationMarkup()
                markup.feed((ROOT / entry).read_text(encoding="utf-8"))
                tag, attrs = markup.by_id["menu-sync"]
                self.assertEqual((tag, attrs["type"]), ("button", "button"))
                self.assertIn("hidden", attrs)
                self.assertNotIn("role", attrs)
                self.assertIn("pane-today", markup.ancestors["menu-sync"])
                self.assertNotIn("course-menu", markup.ancestors["menu-sync"])
