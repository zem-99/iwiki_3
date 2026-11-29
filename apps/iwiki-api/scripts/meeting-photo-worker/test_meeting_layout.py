from types import SimpleNamespace
import unittest
from unittest.mock import patch

from meeting import ClientError, PAGE_FIELDS, validate_pdf, validate_portable_layout

ROSTER = {
    "members": [{"name": "测试同学", "id": "2024001", "date": "2026年9月15日", "votes": "23", "result": "同意"}],
    "news": "第一段新闻稿。\n第二段新闻稿。",
}


def page(text, images, *, width=595.3, height=841.9, rotation=0):
    box = SimpleNamespace(width=width, height=height)
    return SimpleNamespace(mediabox=box, cropbox=box, rotation=rotation, images=[None] * images,
                           extract_text=lambda: text)


def front(member="测试同学 2024001 2026 年 9 月 15 日 23 同意"):
    return page("\n".join((*PAGE_FIELDS[0][:-2], member, *PAGE_FIELDS[0][-2:])), 2)


def back(news="第一段新闻稿。\n第二段新闻稿。", images=4):
    return page("\n".join((*PAGE_FIELDS[1][:-1], news, PAGE_FIELDS[1][-1])), images)


class MeetingLayoutTest(unittest.TestCase):
    def validate(self, *pages):
        with patch("meeting.PdfReader", return_value=SimpleNamespace(pages=pages)):
            validate_pdf("ignored.pdf", ROSTER)

    def rejection(self, regex, *pages):
        with self.assertRaisesRegex(ClientError, regex) as issued:
            self.validate(*pages)
        self.assertEqual(issued.exception.status, 422)

    def test_complete_portrait_a4_passes(self):
        self.validate(front(), back())

    def test_overflow_reports_first_displaced_section(self):
        incomplete = page("\n".join(PAGE_FIELDS[0][:-1]), 1)
        displaced = page(PAGE_FIELDS[0][-1], 1)
        self.rejection("3 页.*团支部书记签字确认.*第 1 页", incomplete, displaced, back())

    def test_missing_page_or_required_section_is_rejected(self):
        self.rejection("第 2 页缺失", front())
        self.rejection("第 2 页缺少.*会议照片", front(), page("\n".join(PAGE_FIELDS[1][:-1]), 3))

    def test_landscape_and_missing_images_are_rejected(self):
        self.rejection("第 2 页不是纵向 A4", front(), page("", 4, width=841.9, height=595.3))
        self.rejection("第 2 页的签字图片或会议照片不完整", front(), back(images=2))

    def test_two_pages_with_missing_business_content_are_rejected(self):
        self.rejection("推优名单第 1 条记录不完整", front("测试同学 2024001 2026 年 9 月 15 日 23"), back())
        self.rejection("会议新闻稿不完整", front(), back("第一段新闻稿。"))

    def test_portable_layout_does_not_release_known_office_overflow(self):
        row = {"name": "测试同学", "id": "2024001", "date": "2026年9月15日", "votes": "23", "result": "同意"}
        case = {"listRows": 14, "members": [row] * 14, "meetingTime": "2026-11-28 13:45", "news": "会议新闻稿"}
        validate_portable_layout(case)
        for count in (15, 16):
            with self.assertRaisesRegex(ClientError, "第 1 页.*Word/WPS"):
                validate_portable_layout(dict(case, listRows=count, members=[row] * count))
        with self.assertRaisesRegex(ClientError, "第 1 页"):
            validate_portable_layout(dict(case, members=[dict(row, name="长字段" * 15), *([row] * 13)]))
        with self.assertRaisesRegex(ClientError, "第 2 页.*新闻稿"):
            validate_portable_layout(dict(case, news="额外的一行\n" * 20))


if __name__ == "__main__":
    unittest.main()
