"""Create an encrypted, consistent Game Jam database and work-image backup."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from urllib.parse import quote
from urllib.request import urlopen

import psycopg
from psycopg import sql


SCHEMAS = ["auth", "public", "game_jam_showcase", "storage"]
DEST = Path("/var/backups/game-jam")
CONFIG = Path("/etc/game-jam-backup")


def collect(stage):
    with psycopg.connect("") as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        snapshot = conn.execute("SELECT pg_export_snapshot()").fetchone()[0]
        subprocess.run([
            "pg_dump", "--format=custom", "--lock-wait-timeout=5s",
            "--snapshot", snapshot, *(f"--schema={s}" for s in SCHEMAS),
            "--file", stage / "database.dump",
        ], check=True)
        tables = conn.execute("""
            SELECT n.nspname, c.relname FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = ANY(%s) AND c.relkind = 'r'
        """, (SCHEMAS,)).fetchall()
        counts = {}
        for schema, table in tables:
            query = sql.SQL("SELECT count(*) FROM ONLY {}").format(sql.Identifier(schema, table))
            counts[f"{schema}.{table}"] = conn.execute(query).fetchone()[0]
        objects = conn.execute("SELECT id, bucket_id, name, metadata FROM storage.objects").fetchall()

    (stage / "objects").mkdir()
    manifest = []
    for object_id, bucket, name, meta in objects:
        if bucket != "game-jam-work-images":
            raise ValueError("Add a download strategy for the new bucket before publishing this backup")
        path = stage / "objects" / str(object_id)
        url = f"{os.environ['STORAGE_ORIGIN']}/storage/v1/object/public/{bucket}/{quote(name)}"
        with urlopen(url, timeout=45) as response, path.open("wb") as out:
            if response.headers.get("ETag", "").strip('"') != meta["eTag"].strip('"'):
                raise ValueError("Object version changed during backup")
            shutil.copyfileobj(response, out)
        if path.stat().st_size != int(meta["size"]):
            raise ValueError("Incomplete object")
        with path.open("rb") as data:
            checksum = hashlib.file_digest(data, "sha256").hexdigest()
        manifest.append(dict(id=str(object_id), bucket=bucket, name=name, sha256=checksum))
    (stage / "manifest.json").write_text(json.dumps({"rows": counts, "objects": manifest}))
    subprocess.run(["pg_restore", "--list", stage / "database.dump"], check=True, stdout=subprocess.DEVNULL)


def main():
    os.umask(0o077)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    archive = DEST / f"game-jam-{stamp}.tar.age"
    with tempfile.TemporaryDirectory(dir=DEST) as work:
        work = Path(work)
        stage = work / "snapshot"
        stage.mkdir()
        collect(stage)
        encrypted = work / "encrypted"
        with subprocess.Popen(["age", "-R", CONFIG / "recipient", "-o", encrypted],
                              stdin=subprocess.PIPE) as proc:
            with proc.stdin, tarfile.open(fileobj=proc.stdin, mode="w|") as tar:
                tar.add(stage, arcname="snapshot")
            if proc.wait() != 0:
                raise RuntimeError("Encryption failed")
        encrypted.rename(archive)
    print(f"Created {archive.name}", flush=True)
    # Only expire older successful snapshots after publishing the replacement.
    for previous in sorted(DEST.glob("game-jam-????????T??????Z.tar.age"))[:-28]:
        previous.unlink()


if __name__ == "__main__":
    main()
