import unittest

from PIL import Image, ImageDraw

from signature_layout import plan_pages, split_photo, suggest_split


class SignatureLayoutTest(unittest.TestCase):
    def page(self, axis):
        width, height = (640, 200) if axis == "x" else (200, 640)
        image = Image.new("RGB", (width, height), "white")
        draw = ImageDraw.Draw(image)
        draw.rectangle((30, 40, 130, 83), fill="#222222")
        last_x, last_y = (490, 104) if axis == "x" else (60, 493)
        draw.rectangle((last_x, last_y, last_x + 65, last_y + 43), fill="#223344")
        return image

    def test_clean_split_preserves_order_and_pixels(self):
        for axis in ("x", "y"):
            with self.subTest(axis=axis):
                image = self.page(axis)
                split = suggest_split(image)
                self.assertEqual(split, {"axis": axis, "fraction": .5})
                first, last = split_photo(image, split)
                result = Image.new("RGB", image.size)
                result.paste(first, (0, 0))
                result.paste(last, (first.width, 0) if axis == "x" else (0, first.height))
                self.assertEqual(image.tobytes(), result.tobytes())

    def test_split_through_faint_handwriting_is_rejected(self):
        image = self.page("x")
        ImageDraw.Draw(image).line((290, 120, 350, 140), fill="#dddddd", width=3)
        self.assertEqual(split_photo(image, {"axis": "x", "fraction": .5}), [])

    def test_pages_preserve_all_parts_with_and_without_roster_space(self):
        image = self.page("x")
        parts = split_photo(image, suggest_split(image))
        room, first, second, ink = plan_pages(parts, 3)
        self.assertEqual((len(first), len(second)), (1, 1))
        self.assertGreater(ink, 0)
        crowded, first, second, _ = plan_pages(parts, 14)
        self.assertLess(crowded, room)
        self.assertEqual(len(first) + len(second), len(parts))


if __name__ == "__main__":
    unittest.main()
