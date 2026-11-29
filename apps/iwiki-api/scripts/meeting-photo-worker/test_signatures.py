import unittest

from PIL import Image, ImageDraw
import numpy as np

from meeting import ClientError
from signature_grid import clean_confirmed_grid
from signatures import crop_image, preserve_ink, soften_grid, soften_red, white_background_ok


class SignatureProcessingTest(unittest.TestCase):
    def test_white_paper_check_separates_pen_from_broad_shadow(self):
        page = Image.new("RGB", (640, 400), "white")
        draw = ImageDraw.Draw(page)
        draw.line((20, 110, 620, 140), fill=(17, 17, 17), width=7)
        draw.ellipse((300, 120, 340, 157), fill=(150, 30, 45))
        self.assertTrue(white_background_ok(page))
        draw.rectangle((80, 245, 608, 345), fill=(236, 224, 209))
        self.assertFalse(white_background_ok(page))

    def test_crop_uses_image_coordinates_without_mutating_source(self):
        original = Image.new("RGB", (200, 150), "white")
        crop = crop_image(original, [.1, .2, .9, .8])
        self.assertEqual(crop.size, (160, 90))
        self.assertEqual(original.size, (200, 150))
        for invalid in ([.3, .2, .2, .9], [0, 0, float("nan"), 1], [0, 0, True, 1], [0, 0, .02, .02]):
            with self.assertRaises(ClientError):
                crop_image(original, invalid)

    def test_white_background_retains_dark_ink_and_detects_red(self):
        original = Image.new("RGB", (250, 180), (211, 193, 150))
        draw = ImageDraw.Draw(original)
        draw.line([(36, 57), (130, 59), (117, 109)], fill="#242029", width=6)
        draw.ellipse((150, 65, 182, 93), fill="#a32e23")
        clean, red = preserve_ink(original)
        self.assertTrue(red)
        self.assertEqual(clean.getpixel((12, 12)), (255, 255, 255))
        self.assertLess(max(clean.getpixel((100, 58))), 60)
        pixel = clean.getpixel((166, 77))
        self.assertGreater(pixel[0] - pixel[1], 40)

    def test_grid_preview_softens_line_and_keeps_crossing(self):
        source = Image.new("L", (360, 150), 255)
        draw = ImageDraw.Draw(source)
        draw.line((0, 70, 359, 70), fill=155, width=2)
        draw.line((178, 32, 178, 109), fill=9, width=5)
        cleaned, changed = soften_grid(source)
        self.assertGreater(changed, 0)
        self.assertGreater(cleaned.getpixel((90, 70))[0], 225)
        before = np.asarray(source)
        after = np.asarray(cleaned)[:, :, 0]
        self.assertTrue(np.array_equal(before[65:76, 173:184], after[65:76, 173:184]))

    def test_automatic_grid_cleanup_protects_dark_faint_and_colored_strokes(self):
        source = Image.new("RGB", (560, 360), "white")
        rules = ImageDraw.Draw(source)
        for y in (65, 125, 185, 245, 305):
            rules.line((6, y, 553, y), fill=(181, 181, 181), width=2)
        handwriting = Image.new("L", source.size)
        for path, color, width in (
            ([(62, 42), (97, 83), (132, 48)], (25, 25, 25), 6),
            ([(222, 104), (234, 125), (268, 125), (279, 143)], (209, 209, 209), 3),
            ([(388, 171), (410, 185), (398, 206)], (141, 74, 91), 5),
        ):
            rules.line(path, fill=color, width=width)
            ImageDraw.Draw(handwriting).line(path, fill=255, width=width)
        cleaned, count = clean_confirmed_grid(source)
        self.assertGreater(count, 1000)
        self.assertGreater(cleaned.getpixel((485, 185))[0], 240)
        proof = np.asarray(handwriting) > 0
        np.testing.assert_array_equal(np.asarray(source)[proof], np.asarray(cleaned)[proof])

    def test_automatic_grid_preserves_unproven_rules(self):
        for lines, rule_tone, ink_tone in (
            ([65], 185, 20),
            ([45, 85, 153, 249], 185, 20),
            ([65, 125, 185, 245, 305], 35, 35),
            ([65, 125, 185, 245, 305], 190, 201),
        ):
            with self.subTest(lines=lines, rule_tone=rule_tone, ink_tone=ink_tone):
                source = Image.new("L", (560, 360), "white")
                draw = ImageDraw.Draw(source)
                for y in lines:
                    draw.line((6, y, 553, y), fill=rule_tone, width=2)
                draw.line([(100, 25), (108, 91), (138, 86)], fill=ink_tone, width=6)
                cleaned, count = clean_confirmed_grid(source)
                self.assertEqual(count, 0)
                self.assertEqual(cleaned.tobytes(), source.tobytes())

    def test_automatic_grid_accepts_resampled_light_rule_edges(self):
        original = Image.new("RGB", (1120, 710), (248, 246, 240))
        draw = ImageDraw.Draw(original)
        for y in (90, 190, 290, 390, 490, 590):
            draw.line((24, y, 1090, y), fill=(208, 206, 200), width=2)
            draw.line([(97, y - 32), (110, y + 8), (150, y - 12)], fill=(40, 49, 60), width=4)
        resized = original.resize((2400, 1521), Image.Resampling.LANCZOS)
        baseline, _ = preserve_ink(resized)
        cleaned, count = clean_confirmed_grid(baseline)
        self.assertGreater(count, 1000)
        gray = np.asarray(baseline)
        deep = gray < 115
        np.testing.assert_array_equal(gray[deep], np.asarray(cleaned)[:, :, 0][deep])

    def test_red_review_only_softens_color_and_keeps_deep_black(self):
        source = Image.new("RGB", (120, 80), "white")
        draw = ImageDraw.Draw(source)
        draw.rectangle((15, 15, 70, 60), fill=(160, 30, 24))
        draw.line((29, 10, 32, 68), fill=(20, 21, 21), width=4)
        result, changed = soften_red(source)
        self.assertGreater(changed, 0)
        self.assertGreater(result.getpixel((60, 30))[1], 100)
        self.assertEqual(result.getpixel((30, 35)), source.getpixel((30, 35)))
        self.assertEqual(result.getpixel((100, 55)), (255, 255, 255))


if __name__ == "__main__":
    unittest.main()
