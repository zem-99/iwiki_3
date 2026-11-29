from time import monotonic


class ArtifactCache:
    """FIFO cache with an expiry deadline independent of wall-clock changes."""

    def __init__(self, limit, on_evict=None, *, lifetime=20 * 60, now=monotonic):
        self.limit = limit
        self.on_evict = on_evict
        self.lifetime = lifetime
        self.now = now
        self.entries = {}

    def put(self, key, value):
        self.expire()
        if key in self.entries:
            self._remove(key)
        if len(self.entries) >= self.limit:
            self._remove(next(iter(self.entries)))
        self.entries[key] = (self.now() + self.lifetime, value)

    def get(self, key):
        item = self.entries.get(key)
        if item is None:
            return None
        deadline, value = item
        if deadline <= self.now():
            self._remove(key)
            return None
        return value

    def expire(self):
        now = self.now()
        for key, (deadline, _) in list(self.entries.items()):
            if deadline <= now:
                self._remove(key)

    def _remove(self, key):
        _, value = self.entries.pop(key)
        if self.on_evict is not None:
            self.on_evict(value)

class PhotoCache(ArtifactCache):
    """Byte-weighted LRU. New photos may evict only their own uploader's entries."""

    def __init__(self, limit, byte_limit, actor_limit, actor_count, **kwargs):
        super().__init__(limit, **kwargs)
        self.byte_limit = byte_limit
        self.actor_limit = actor_limit
        self.actor_count = actor_count
        self.weights = {}
        self.total_bytes = 0

    def put(self, key, value, actor, weight):
        self.expire()
        own = [item for item in self.entries if self.weights[item][0] == actor]
        own_bytes = sum(self.weights[item][1] for item in own)
        if (weight > self.actor_limit or self.total_bytes - own_bytes + weight > self.byte_limit or
                len(self.entries) - len(own) >= self.limit):
            return False
        count = len(own)
        for oldest in own:
            if (count < self.actor_count and own_bytes + weight <= self.actor_limit and
                    len(self.entries) < self.limit and self.total_bytes + weight <= self.byte_limit):
                break
            own_bytes -= self.weights[oldest][1]
            self._remove(oldest)
            count -= 1
        self.entries[key] = (self.now() + self.lifetime, value)
        self.weights[key] = (actor, weight)
        self.total_bytes += weight
        return True

    def get(self, key):
        item = super().get(key)
        if item is not None:
            self.entries[key] = self.entries.pop(key)
        return item

    def _remove(self, key):
        _, weight = self.weights.pop(key)
        self.total_bytes -= weight
        super()._remove(key)
