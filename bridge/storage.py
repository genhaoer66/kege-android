"""Encrypted credential persistence and local snapshot files."""
import ctypes
import json
import os
from pathlib import Path
import tempfile


class StorageError(IOError):
    pass


class WindowsDPAPI(object):
    """Current-user DPAPI wrapper. It is never called on non-Windows hosts."""

    @staticmethod
    def _crypt(payload, protect):
        if os.name != "nt":
            raise StorageError("DPAPI is only available on Windows")
        from ctypes import wintypes

        class DataBlob(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD),
                        ("pbData", ctypes.POINTER(ctypes.c_byte))]

        crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        blob_pointer = ctypes.POINTER(DataBlob)
        crypt32.CryptProtectData.argtypes = [blob_pointer, wintypes.LPCWSTR, blob_pointer,
                                             wintypes.LPVOID, wintypes.LPVOID, wintypes.DWORD, blob_pointer]
        crypt32.CryptProtectData.restype = wintypes.BOOL
        crypt32.CryptUnprotectData.argtypes = [blob_pointer, ctypes.POINTER(wintypes.LPWSTR), blob_pointer,
                                               wintypes.LPVOID, wintypes.LPVOID, wintypes.DWORD, blob_pointer]
        crypt32.CryptUnprotectData.restype = wintypes.BOOL
        kernel32.LocalFree.argtypes = [wintypes.HLOCAL]
        kernel32.LocalFree.restype = wintypes.HLOCAL

        input_buffer = ctypes.create_string_buffer(payload)
        source = DataBlob(len(payload), ctypes.cast(input_buffer, ctypes.POINTER(ctypes.c_byte)))
        output = DataBlob()
        flags = 0x1  # CRYPTPROTECT_UI_FORBIDDEN
        if protect:
            ok = crypt32.CryptProtectData(ctypes.byref(source), None, None, None, None,
                                          flags, ctypes.byref(output))
        else:
            ok = crypt32.CryptUnprotectData(ctypes.byref(source), None, None, None, None,
                                            flags, ctypes.byref(output))
        if not ok:
            raise StorageError("当前 Windows 用户的凭据加密操作失败")
        try:
            return ctypes.string_at(output.pbData, output.cbData)
        finally:
            kernel32.LocalFree(output.pbData)

    @classmethod
    def protect(cls, payload):
        return cls._crypt(payload, True)

    @classmethod
    def unprotect(cls, payload):
        return cls._crypt(payload, False)


def _atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            os.chmod(str(path.parent), 0o700)
        except OSError:
            pass
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(prefix=".kege-", dir=str(path.parent), delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(str(temporary), str(path))
        if os.name != "nt":
            os.chmod(str(path), 0o600)
    except OSError as exc:
        if temporary is not None:
            try:
                temporary.unlink()
            except OSError:
                pass
        raise StorageError("本机文件保存失败") from exc


class CredentialVault(object):
    def __init__(self, root, protector=None, platform=None):
        self.root = Path(root)
        self.path = self.root / "credentials.dpapi"
        self.platform = platform or os.name
        self.protector = protector or WindowsDPAPI

    @property
    def available(self):
        return self.platform == "nt"

    def save(self, username, password):
        if not self.available:
            return False
        raw = json.dumps({"username": username, "password": password},
                         ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        encrypted = self.protector.protect(raw)
        _atomic_write(self.path, encrypted)
        return True

    def load(self):
        if not self.available or not self.path.is_file():
            return None
        try:
            raw = self.protector.unprotect(self.path.read_bytes())
            value = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            raise StorageError("本机保存的凭据无法解密") from exc
        if (not isinstance(value, dict) or not isinstance(value.get("username"), str) or
                not isinstance(value.get("password"), str) or not value["username"] or not value["password"]):
            raise StorageError("本机保存的凭据格式无效")
        return value

    def clear(self):
        try:
            if self.path.exists():
                self.path.unlink()
        except OSError as exc:
            raise StorageError("本机凭据清理失败") from exc


class BridgeStorage(object):
    def __init__(self, root):
        self.root = Path(root)
        self.snapshots_dir = self.root / "snapshots"
        self.settings_path = self.root / "settings.json"

    @staticmethod
    def snapshot_filename(semester_id):
        import hashlib
        digest = hashlib.sha256(str(semester_id).encode("utf-8")).hexdigest()
        return digest + ".json"

    def load_snapshots(self):
        result = {}
        try:
            files = list(self.snapshots_dir.glob("*.json"))
        except OSError as exc:
            raise StorageError("本机课表缓存读取失败") from exc
        for path in files:
            try:
                value = json.loads(path.read_text(encoding="utf-8"))
                semester_id = value.get("semesterId") if isinstance(value, dict) else None
                if isinstance(semester_id, str) and semester_id:
                    result[semester_id] = value
            except (OSError, ValueError):
                continue
        return result

    def save_snapshot(self, snapshot):
        semester_id = snapshot.get("semesterId")
        if not isinstance(semester_id, str) or not semester_id:
            raise StorageError("课表缓存缺少本机学期标识")
        data = (json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        _atomic_write(self.snapshots_dir / self.snapshot_filename(semester_id), data)

    def load_settings(self):
        if not self.settings_path.is_file():
            return {}
        try:
            value = json.loads(self.settings_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise StorageError("本机设置读取失败") from exc
        return value if isinstance(value, dict) else {}

    def save_settings(self, settings):
        data = (json.dumps(settings, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        _atomic_write(self.settings_path, data)

    def clear(self):
        try:
            if self.settings_path.exists():
                self.settings_path.unlink()
            if self.snapshots_dir.exists():
                for path in self.snapshots_dir.glob("*.json"):
                    path.unlink()
                self.snapshots_dir.rmdir()
        except OSError as exc:
            raise StorageError("本机缓存清理失败") from exc
