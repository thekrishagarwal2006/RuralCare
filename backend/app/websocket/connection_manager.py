import json
import uuid
import asyncio
from collections import deque
from datetime import datetime, timezone
from typing import Dict, Set, Optional, List
from fastapi import WebSocket
import redis.asyncio as aioredis
from app.core.config import settings


class ConnectionManager:
    """Real-time WebSocket & Redis Pub/Sub manager with sequencing, heartbeat, and role-channel routing."""

    def __init__(self):
        self.active_connections: Dict[str, Set[WebSocket]] = {}
        self.redis: Optional[aioredis.Redis] = None
        self._pubsub = None
        self._subscriber_task: Optional[asyncio.Task] = None
        self._instance_id: str = uuid.uuid4().hex
        self._seq: int = 0
        self._seq_lock = asyncio.Lock()
        # Keep recent envelopes in memory for quick reconnect reconciliation per channel
        self._recent_events: deque = deque(maxlen=300)

    def next_metadata(self) -> dict:
        self._seq += 1
        return {
            "event_id": str(uuid.uuid4()),
            "seq": self._seq,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "source_instance": self._instance_id,
        }

    async def connect(self, websocket: WebSocket, channel: str, user_role: str = "GUEST"):
        await websocket.accept()
        if channel not in self.active_connections:
            self.active_connections[channel] = set()
        self.active_connections[channel].add(websocket)

        # Send immediate initial handshake with current server seq & UTC timestamp
        hello = {
            "event_id": str(uuid.uuid4()),
            "seq": self._seq,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "event_type": "CONNECTED",
            "channel": channel,
            "data": {
                "channel": channel,
                "role": user_role,
                "current_seq": self._seq,
                "redis_enabled": self.redis is not None,
            },
        }
        await websocket.send_text(json.dumps(hello))

    def disconnect(self, websocket: WebSocket, channel: str):
        if channel in self.active_connections:
            self.active_connections[channel].discard(websocket)
            if not self.active_connections[channel]:
                del self.active_connections[channel]

    def get_events_since(self, channel: str, last_seq: int) -> List[dict]:
        """Return missed envelopes for a channel whose seq > last_seq."""
        missed = []
        for item in list(self._recent_events):
            if item.get("seq", 0) <= last_seq:
                continue
            item_ch = item.get("channel")
            if channel in ("command-center", "admin") or item_ch == channel:
                missed.append(item)
        return missed

    async def _send_to_channel(self, channel: str, payload_str: str):
        if channel not in self.active_connections:
            return
        disconnected = []
        for connection in list(self.active_connections[channel]):
            try:
                await connection.send_text(payload_str)
            except Exception:
                disconnected.append(connection)
        for conn in disconnected:
            self.disconnect(conn, channel)

    async def broadcast(
        self,
        channel: str,
        message: dict,
        extra_channels: Optional[List[str]] = None,
    ):
        payload = json.dumps(message)
        delivered_channels: Set[str] = set()

        async def deliver(target: str):
            if target in delivered_channels:
                return
            delivered_channels.add(target)
            await self._send_to_channel(target, payload)

        await deliver(channel)

        if extra_channels:
            for ch in extra_channels:
                if ch:
                    await deliver(ch)

        # Command center and Admin always get full operational visibility
        if channel != "command-center":
            await deliver("command-center")
        if channel != "admin":
            await deliver("admin")

    async def init_redis(self):
        if settings.is_production and "localhost" in settings.REDIS_URL:
            self.redis = None
            self._pubsub = None
            return
        try:
            self.redis = aioredis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=1.5,
                socket_timeout=1.5,
            )
            await self.redis.ping()
            self._pubsub = self.redis.pubsub()
            await self._pubsub.psubscribe(
                "hospital/*", "ambulance/*", "phc/*", "command-center", "admin", "network"
            )
            self._subscriber_task = asyncio.create_task(self._redis_subscriber_loop())
        except Exception:
            self.redis = None
            self._pubsub = None

    async def close_redis(self):
        if self._subscriber_task and not self._subscriber_task.done():
            self._subscriber_task.cancel()
            try:
                await self._subscriber_task
            except asyncio.CancelledError:
                pass
        if self._pubsub:
            try:
                await self._pubsub.close()
            except Exception:
                pass
        if self.redis:
            try:
                await self.redis.close()
            except Exception:
                pass

    async def _redis_subscriber_loop(self):
        if not self._pubsub:
            return
        try:
            async for raw in self._pubsub.listen():
                if raw.get("type") not in ("pmessage", "message"):
                    continue
                try:
                    msg = json.loads(raw["data"])
                except Exception:
                    continue
                # Skip events originated by this worker instance (already broadcast locally)
                if msg.get("source_instance") == self._instance_id:
                    continue
                target_channel = msg.get("channel") or raw.get("channel")
                extra = msg.get("extra_channels")
                if target_channel:
                    await self.broadcast(target_channel, msg, extra_channels=extra)
        except asyncio.CancelledError:
            return
        except Exception:
            # Do not crash worker if Redis drops momentarily
            pass

    async def publish_event(
        self,
        channel: str,
        event_type: str,
        data: dict,
        extra_channels: Optional[List[str]] = None,
    ):
        meta = self.next_metadata()
        event_payload = {
            "event_id": meta["event_id"],
            "seq": meta["seq"],
            "timestamp": meta["timestamp"],
            "source_instance": meta["source_instance"],
            "event_type": event_type,
            "channel": channel,
            "extra_channels": extra_channels or [],
            "data": data,
        }
        self._recent_events.append(event_payload)

        if self.redis:
            try:
                await self.redis.publish(channel, json.dumps(event_payload))
            except Exception:
                pass

        await self.broadcast(channel, event_payload, extra_channels=extra_channels)


ws_manager = ConnectionManager()
