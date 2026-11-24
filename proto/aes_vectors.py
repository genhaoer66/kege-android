"""Fixed AES-CBC/PKCS7 vectors using only synthetic input."""
import json

from Crypto.Cipher import AES
from Crypto.Util.Padding import pad


def vectors():
    cases = [b"", b"a", b"x" * 15, b"x" * 16, b"x" * 17,
             b"a" * 64 + "\u6d4b\u8bd5\U0001f512".encode("utf-8")]
    for index, message in enumerate(cases):
        key = bytes(range((16, 24, 32)[index % 3]))
        iv = bytes(range(16, 32))
        encrypted = AES.new(key, AES.MODE_CBC, iv).encrypt(pad(message, 16))
        yield dict(message=message.hex(), key=key.hex(), iv=iv.hex(), expected=encrypted.hex())


if __name__ == "__main__":
    print(json.dumps(list(vectors())))
