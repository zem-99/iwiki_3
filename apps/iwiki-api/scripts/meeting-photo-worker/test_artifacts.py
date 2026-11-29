import unittest

from artifacts import ArtifactCache, PhotoCache


class ArtifactCacheTest(unittest.TestCase):
    def test_idle_expiry_evicts_at_the_deadline(self):
        now = [20]
        evicted = []
        cache = ArtifactCache(2, evicted.append, lifetime=5, now=lambda: now[0])
        cache.put("photo", "photo bytes")
        now[0] = 24
        cache.expire()
        self.assertEqual(cache.get("photo"), "photo bytes")
        now[0] = 25
        cache.expire()
        self.assertEqual(evicted, ["photo bytes"])
        self.assertIsNone(cache.get("photo"))

    def test_capacity_eviction_and_read_after_expiry(self):
        now = [0]
        evicted = []
        cache = ArtifactCache(1, evicted.append, lifetime=3, now=lambda: now[0])
        cache.put("first", "old directory")
        cache.put("second", "new directory")
        self.assertIsNone(cache.get("first"))
        now[0] = 3
        self.assertIsNone(cache.get("second"))
        self.assertEqual(evicted, ["old directory", "new directory"])

class PhotoCacheTest(unittest.TestCase):
    def test_limits_and_eviction_are_scoped_to_uploader(self):
        cache = PhotoCache(4, 10, 7, 2)
        self.assertTrue(cache.put("a", "a", "first", 4))
        self.assertTrue(cache.put("b", "b", "first", 3))
        self.assertTrue(cache.put("c", "c", "second", 3))
        self.assertEqual(cache.get("a"), "a")
        self.assertTrue(cache.put("d", "d", "first", 3))
        self.assertIsNone(cache.get("b"))
        self.assertFalse(cache.put("e", "e", "third", 1))
        self.assertEqual(cache.get("c"), "c")
        self.assertEqual(cache.total_bytes, 10)


if __name__ == "__main__":
    unittest.main()
