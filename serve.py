#!/usr/bin/env python3
"""
serve.py — Lightweight zero-dependency server for KerfCraft PWA.
Serves on localhost (for your Mac) and your local Wi-Fi IP (for Android).
"""

import http.server
import mimetypes
import os
import socket
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
ROOT = os.path.dirname(os.path.abspath(__file__))

mimetypes.add_type('application/manifest+json', '.webmanifest')
mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('image/svg+xml', '.svg')


class KerfHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        # Prevent stale HTTP caching so Service Worker & app updates load immediately
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


if __name__ == '__main__':
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('0.0.0.0', PORT), KerfHandler) as httpd:
        lan_ip = get_lan_ip()
        print('\n🪚 KerfCraft Woodworking Cutlist PWA is running!')
        print(f'   Laptop (macOS):  http://localhost:{PORT}')
        if lan_ip:
            print(f'   Android (Wi-Fi): http://{lan_ip}:{PORT}')
        print('   Unit tests:      http://localhost:{}/test.html'.format(PORT))
        print('\nPress Ctrl+C to stop.\n')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\nStopped.')
