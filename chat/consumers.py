"""
Chat Consumer
Handles WebSocket connections for the hidden chat.
Messages are NEVER stored — pure in-memory ephemeral relay.
Max 2 users per room.
"""

import json
from channels.generic.websocket import AsyncWebsocketConsumer

# Track active connections per room (in-memory only, resets on restart)
room_connections = {}


class ChatConsumer(AsyncWebsocketConsumer):
    ROOM_NAME = 'hidden_room_alpha'
    MAX_USERS = 2

    async def connect(self):
        self.room_group_name = f'chat_{self.ROOM_NAME}'

        # Track connections
        if self.room_group_name not in room_connections:
            room_connections[self.room_group_name] = set()

        # Only allow 2 users
        if len(room_connections[self.room_group_name]) >= self.MAX_USERS:
            await self.close(code=4001)
            return

        room_connections[self.room_group_name].add(self.channel_name)

        # Join channel group
        await self.channel_layer.group_add(
            self.room_group_name,
            self.channel_name
        )
        await self.accept()

        # Notify group about user count (so UI can show "connected")
        count = len(room_connections[self.room_group_name])
        await self.channel_layer.group_send(
            self.room_group_name,
            {
                'type': 'system_message',
                'count': count,
            }
        )

    async def disconnect(self, close_code):
        if hasattr(self, 'room_group_name'):
            room_connections.get(self.room_group_name, set()).discard(self.channel_name)

            await self.channel_layer.group_discard(
                self.room_group_name,
                self.channel_name
            )

            count = len(room_connections.get(self.room_group_name, set()))
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    'type': 'system_message',
                    'count': count,
                }
            )

    async def receive(self, text_data):
        """
        Receive encrypted message from WebSocket, relay to group.
        Server NEVER decrypts — only forwards the AES ciphertext.
        """
        try:
            data = json.loads(text_data)
            encrypted_msg = data.get('message', '')
            sender_id = data.get('sender_id', 'unknown')

            if not encrypted_msg:
                return

            # Relay encrypted payload — server is intentionally blind
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    'type': 'chat_message',
                    'message': encrypted_msg,
                    'sender_id': sender_id,
                    'channel': self.channel_name,
                }
            )
        except (json.JSONDecodeError, Exception):
            pass

    async def chat_message(self, event):
        """Send encrypted message to WebSocket client."""
        await self.send(text_data=json.dumps({
            'type': 'message',
            'message': event['message'],
            'sender_id': event['sender_id'],
            'is_self': event['channel'] == self.channel_name,
        }))

    async def system_message(self, event):
        """Send connection count updates."""
        await self.send(text_data=json.dumps({
            'type': 'system',
            'count': event['count'],
        }))
