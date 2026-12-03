"""
Post-deployment live smoke test for RuralCare production or staging stacks.
Usage:
  python scripts/verify_live_stack.py --base-url https://app.ruralcare.in --username command1 --password command123
"""
import argparse
import asyncio
import json
import time
import httpx
import websockets


async def verify(base_url: str, username: str, password: str):
    base = base_url.rstrip("/")
    ws_base = base.replace("https://", "wss://").replace("http://", "ws://")

    async with httpx.AsyncClient(timeout=15.0) as client:
        h = await client.get(f"{base}/health")
        print("[1] /health:", h.status_code, h.json())
        assert h.status_code == 200 and h.json().get("database_connected") is True

        hier = await client.get(f"{base}/api/v1/hospitals/locations/hierarchy")
        print("[2] /hospitals/locations/hierarchy:", hier.status_code, hier.json())
        assert hier.status_code == 200

        login = await client.post(
            f"{base}/api/v1/auth/login",
            json={"username": username, "password": password},
        )
        print("[3] /auth/login:", login.status_code)
        assert login.status_code == 200
        token = login.json()["access_token"]

    ws_url = f"{ws_base}/ws/command-center?token={token}"
    async with websockets.connect(ws_url) as ws:
        hello = json.loads(await ws.recv())
        print("[4] WebSocket CONNECTED:", hello.get("event_type"), "seq=", hello.get("seq"))
        t0 = time.perf_counter()
        await ws.send(json.dumps({"type": "PING", "client_ts": int(time.time() * 1000)}))
        pong = json.loads(await ws.recv())
        rtt = (time.perf_counter() - t0) * 1000
        print(f"[5] WebSocket PONG RTT: {rtt:.1f} ms")
        assert pong.get("event_type") == "PONG"

    print("\nALL LIVE STACK CHECKS PASSED.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:8001")
    parser.add_argument("--username", default="command1")
    parser.add_argument("--password", default="command123")
    args = parser.parse_args()
    asyncio.run(verify(args.base_url, args.username, args.password))
