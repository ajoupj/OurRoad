
from __future__ import annotations

import hashlib
import hmac
import os
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol
from urllib.parse import quote, urlsplit


class TileStore(Protocol):
    def put(self, key: str, body: bytes) -> None: ...
    def get(self, key: str) -> bytes | None: ...


class DirStore:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)

    def put(self, key: str, body: bytes) -> None:
        if ".." in key.split("/"):
            raise ValueError("잘못된 키")
        path = self.root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)

    def get(self, key: str) -> bytes | None:
        path = self.root / key
        return path.read_bytes() if path.is_file() else None


class MemoryStore:

    def __init__(self, fail_after: int | None = None) -> None:
        self.objects: dict[str, bytes] = {}
        self.fail_after = fail_after

    def put(self, key: str, body: bytes) -> None:
        if self.fail_after is not None and len(self.objects) >= self.fail_after:
            raise OSError("업로드 실패(시험)")
        self.objects[key] = body

    def get(self, key: str) -> bytes | None:
        return self.objects.get(key)


def sign_s3(
    *,
    method: str,
    host: str,
    path: str,
    headers: dict[str, str],
    payload_hash: str,
    access_key: str,
    secret_key: str,
    region: str,
    now: datetime,
) -> tuple[str, str]:
    amz_date = now.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    day = amz_date[:8]
    h = {k.lower(): v.strip() for k, v in headers.items()}
    h.update({"host": host, "x-amz-content-sha256": payload_hash, "x-amz-date": amz_date})
    names = sorted(h)
    canonical_path = "/".join(quote(seg, safe="-_.~") for seg in path.split("/"))
    canonical = "\n".join(
        [method, canonical_path, "", *[f"{n}:{h[n]}" for n in names], "", ";".join(names), payload_hash]
    )
    scope = f"{day}/{region}/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])

    def mac(key: bytes, msg: str) -> bytes:
        return hmac.new(key, msg.encode(), hashlib.sha256).digest()

    k = mac(mac(mac(mac(f"AWS4{secret_key}".encode(), day), region), "s3"), "aws4_request")
    sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
    return (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={';'.join(names)}, Signature={sig}",
        amz_date,
    )


class S3Store:

    def __init__(self, endpoint: str, access_key: str, secret_key: str, bucket: str, region: str = "us-east-1") -> None:
        u = urlsplit(endpoint)
        if u.scheme not in ("http", "https") or not u.netloc:
            raise ValueError("OBJECT_STORE_ENDPOINT 형식 오류")
        self.base = f"{u.scheme}://{u.netloc}"
        self.host = u.netloc
        self.access_key, self.secret_key, self.bucket, self.region = access_key, secret_key, bucket, region

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> S3Store:
        e = dict(os.environ if env is None else env)
        missing = [
            k
            for k in ("OBJECT_STORE_ENDPOINT", "OBJECT_STORE_ACCESS_KEY", "OBJECT_STORE_SECRET_KEY", "OBJECT_STORE_BUCKET_ENV_TILES")
            if not e.get(k)
        ]
        if missing:
            raise RuntimeError(f"객체 저장소 설정 없음: {', '.join(missing)}")
        return cls(
            e["OBJECT_STORE_ENDPOINT"],
            e["OBJECT_STORE_ACCESS_KEY"],
            e["OBJECT_STORE_SECRET_KEY"],
            e["OBJECT_STORE_BUCKET_ENV_TILES"],
            e.get("OBJECT_STORE_REGION") or "us-east-1",
        )

    def _call(self, method: str, key: str, body: bytes = b"", headers: dict[str, str] | None = None) -> tuple[int, bytes]:
        if ".." in key.split("/"):
            raise ValueError("잘못된 키")
        path = f"/{self.bucket}/{key}"
        extra = dict(headers or {})
        payload_hash = hashlib.sha256(body).hexdigest()
        auth, amz_date = sign_s3(
            method=method,
            host=self.host,
            path=path,
            headers=extra,
            payload_hash=payload_hash,
            access_key=self.access_key,
            secret_key=self.secret_key,
            region=self.region,
            now=datetime.now(UTC),
        )
        canonical_path = "/".join(quote(seg, safe="-_.~") for seg in path.split("/"))
        req = urllib.request.Request(
            self.base + canonical_path,
            data=body if method == "PUT" else None,
            method=method,
            headers={**extra, "authorization": auth, "x-amz-date": amz_date, "x-amz-content-sha256": payload_hash},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as res:  # noqa: S310 — 설정된 저장소 주소만
                return res.status, res.read()
        except urllib.error.HTTPError as err:
            return err.code, b""

    def put(self, key: str, body: bytes) -> None:
        status, _ = self._call("PUT", key, body, {"content-type": "image/png"})
        if status >= 300:
            raise OSError(f"타일 업로드 실패: HTTP {status}")

    def get(self, key: str) -> bytes | None:
        status, data = self._call("GET", key)
        if status == 404:
            return None
        if status >= 300:
            raise OSError(f"타일 읽기 실패: HTTP {status}")
        return data
