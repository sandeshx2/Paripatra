import { execFileSync } from 'node:child_process';
execFileSync('python3', ['-c', `
import asyncio, fcntl, tempfile, time
from cache_lock import SingleFlight, _Flight, acquire_lock, fetch_once

def check_timeout(call):
    start = time.monotonic()
    try:
        call()
        raise AssertionError('expected a timeout')
    except TimeoutError:
        assert 0.06 < time.monotonic() - start < 0.8

sf = SingleFlight()
f = sf._flights['k'] = _Flight()
check_timeout(lambda: sf.wait_for('k', timeout=0.1))
f.value = 81
f.done.set()
assert sf.wait_for('k', timeout=0.1) == 81
assert sf.wait_for('absent') is None
with tempfile.NamedTemporaryFile() as file, open(file.name, 'r+') as other:
    fcntl.flock(file, fcntl.LOCK_EX)
    check_timeout(lambda: acquire_lock(other.fileno(), timeout=0.1))
    fcntl.flock(file, fcntl.LOCK_UN)
    acquire_lock(other.fileno(), timeout=0.1)
    try:
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        raise AssertionError('lock never acquired')
    except BlockingIOError:
        pass
class FakeSession:
    closed = 0
    async def __aenter__(self): return self
    async def __aexit__(self, *args): await self.close()
    async def get(self):
        if failing: raise RuntimeError('boom')
        return 'ok'
    async def close(self): self.closed += 1
for failing in (False, True):
    session = FakeSession()
    try:
        result = asyncio.run(fetch_once(lambda: session))
        assert not failing and result == 'ok'
    except RuntimeError as error:
        assert failing and str(error) == 'boom'
    assert session.closed == 1
`], {timeout:2500, killSignal:'SIGKILL'});
