"""Start the T-80 local bridge on the LAN with an ephemeral access secret."""
import argparse
import ipaddress
import secrets
import socket
import sys

from .api import BridgeApi
from .config import BridgeConfig, ConfigurationError
from .server import BridgeHttpServer


def private_ipv4_addresses():
    found = set()
    try:
        values = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET, socket.SOCK_STREAM)
    except OSError:
        values = []
    for value in values:
        address = value[4][0]
        try:
            parsed = ipaddress.ip_address(address)
        except ValueError:
            continue
        if parsed.version == 4 and parsed.is_private and not parsed.is_loopback and not parsed.is_link_local:
            found.add(address)
    return sorted(found, key=lambda item: tuple(int(part) for part in item.split(".")))


def render_qr(text):
    import qrcode
    qr = qrcode.QRCode(border=2, box_size=1, error_correction=qrcode.constants.ERROR_CORRECT_M)
    qr.add_data(text)
    qr.make(fit=True)
    return "\n".join("".join("██" if cell else "  " for cell in row) for row in qr.get_matrix())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0", help="bind address (default: all LAN interfaces)")
    parser.add_argument("--port", type=int, default=8765, help="HTTP port (default: 8765)")
    parser.add_argument("--data-dir", help="local bridge data directory")
    args = parser.parse_args(argv)
    if not 0 <= args.port <= 65535:
        parser.error("port must be between 0 and 65535")
    if args.host not in ("0.0.0.0", "127.0.0.1"):
        parser.error("host must be 0.0.0.0 or 127.0.0.1")
    try:
        config = BridgeConfig.from_environment(data_dir=args.data_dir)
    except ConfigurationError as error:
        print(str(error), file=sys.stderr)
        return 2
    try:
        token = secrets.token_urlsafe(32)
        api = BridgeApi(config)
        with BridgeHttpServer((args.host, args.port), api, token) as server:
            addresses = ["127.0.0.1"] if args.host != "0.0.0.0" else private_ipv4_addresses()
            if not addresses:
                addresses = ["127.0.0.1"]
                print("未检测到私有 IPv4 地址；二维码仅能在本机打开。", flush=True)
            urls = ["http://{}:{}/#kege={}".format(address, server.server_port, token)
                    for address in addresses]
            print("课格本地桥已启动。以下访问地址包含随机口令，请勿转发：", flush=True)
            for url in urls:
                print(url, flush=True)
            try:
                print(render_qr(urls[0]), flush=True)
            except ImportError:
                print("未安装二维码依赖；请安装 bridge/requirements.txt 后重试。", file=sys.stderr)
                return 2
            print("仅在可信局域网使用；按 Ctrl+C 停止服务。", flush=True)
            server.serve_forever(poll_interval=0.25)
    except OSError:
        print("本地桥无法启动：端口不可用或网络权限不足。", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("课格本地桥已停止。", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
