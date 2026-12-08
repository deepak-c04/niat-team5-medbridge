"""Focused no-network checks for FastAPI gateway readiness and size guards."""
import asyncio
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import app as gateway


class FakeProcess:
    def __init__(self, exit_code=None):
        self.exit_code = exit_code
        self.terminated = False

    def poll(self):
        return self.exit_code

    def terminate(self):
        self.terminated = True
        self.exit_code = 0

    def wait(self, timeout=None):
        return self.exit_code or 0


class FakeRequest:
    method = "POST"
    headers = {}
    url = type("URL", (), {"query": ""})()

    def __init__(self, chunks):
        self.chunks = chunks
        self.consumed = 0

    async def stream(self):
        for chunk in self.chunks:
            self.consumed += 1
            yield chunk


class GatewayBoundaryTests(unittest.TestCase):
    def test_health_returns_503_if_node_child_is_dead_or_not_ready(self):
        with patch.object(gateway, "node_process", FakeProcess(exit_code=1)):
            response = gateway.health()
            self.assertEqual(response.status_code, 503)
            self.assertFalse(json.loads(response.body)["workflowBackendReady"])
        with patch.object(gateway, "node_process", FakeProcess()), patch.object(gateway, "node_backend_ready", return_value=False):
            response = gateway.health()
            self.assertEqual(response.status_code, 503)

    def test_readiness_probe_accepts_protected_route_401_without_network(self):
        error = __import__("urllib.error", fromlist=["HTTPError"]).HTTPError("url", 401, "unauthorized", {}, None)
        with patch.object(gateway.urllib.request, "urlopen", side_effect=error):
            self.assertTrue(gateway.node_backend_ready())
        with patch.object(gateway.urllib.request, "urlopen", side_effect=OSError("offline")):
            self.assertFalse(gateway.node_backend_ready())

    def test_startup_does_not_yield_before_node_readiness(self):
        process = FakeProcess()
        manager = gateway.lifespan(gateway.app)
        with patch.object(gateway.subprocess, "Popen", return_value=process), patch.object(gateway, "wait_for_node_backend", return_value=False):
            with self.assertRaisesRegex(RuntimeError, "failed readiness"):
                asyncio.run(manager.__aenter__())
        self.assertTrue(process.terminated)

    def test_request_stream_stops_at_gateway_limit_before_forwarding(self):
        request = FakeRequest([b"a" * (gateway.MAX_PROXY_BODY - 3), b"b" * 4, b"later"])
        with self.assertRaises(gateway.HTTPException) as error:
            asyncio.run(gateway.bounded_request_body(request))
        self.assertEqual(error.exception.status_code, 413)
        self.assertEqual(request.consumed, 2)

    def test_proxy_rejects_oversized_body_without_upstream_request(self):
        request = FakeRequest([b"x" * (gateway.MAX_PROXY_BODY + 1)])
        with patch.object(gateway, "node_process", FakeProcess()), patch.object(gateway.urllib.request, "urlopen", side_effect=AssertionError("upstream must not be called")):
            response = asyncio.run(gateway.proxy_api("state", request))
        self.assertEqual(response.status_code, 413)


if __name__ == "__main__":
    unittest.main()
