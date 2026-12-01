"""Supabase JSONB persistence adapter for the existing game engine."""
from __future__ import annotations

import json
import os
import time
from typing import Any

from supabase import Client, create_client


class SupabaseRoomStore:
    def __init__(self, url: str, service_key: str):
        self.client: Client = create_client(url, service_key)

    @classmethod
    def from_env(cls) -> "SupabaseRoomStore | None":
        url = os.environ.get("SUPABASE_URL")
        key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        if not url or not key:
            return None
        return cls(url, key)

    def load_all(self, ttl_seconds: int = 3 * 24 * 3600) -> list[dict[str, Any]]:
        cutoff = time.time() - ttl_seconds
        response = self.client.table("game_rooms").select("code,state,updated_at").execute()
        states = []
        for row in response.data or []:
            state = row["state"]
            timestamp = state.get("updatedAt")
            if timestamp is None:
                from datetime import datetime
                timestamp = datetime.fromisoformat(row["updated_at"].replace("Z", "+00:00")).timestamp()
            if float(timestamp) >= cutoff:
                states.append(state)
            else:
                self.client.table("game_rooms").delete().eq("code", row["code"]).execute()
        return states

    def save(self, state: dict[str, Any]) -> None:
        snapshot = json.loads(json.dumps(state))
        updated = float(snapshot.get("updatedAt", time.time()))
        self.client.table("game_rooms").upsert({
            "code": snapshot["code"],
            "state": snapshot,
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(snapshot.get("createdAt", updated))),
            "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(updated)),
            "expires_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(updated + 3 * 24 * 3600)),
        }, on_conflict="code").execute()

    def get(self, code: str) -> dict[str, Any] | None:
        response = self.client.table("game_rooms").select("state").eq("code", code).limit(1).execute()
        return response.data[0]["state"] if response.data else None
