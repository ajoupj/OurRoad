
from __future__ import annotations

import argparse
import json
import os
from datetime import date

COMMANDS = ("lst-ndvi", "dem", "shade")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="satellite", description="위성 배치(수동 일회성, JOB-06·07)")
    parser.add_argument("command", choices=COMMANDS)
    parser.add_argument("--metric", choices=("NDVI", "LST"), help="lst-ndvi: 지표")
    parser.add_argument("--region", help="지역 코드(core.region.code) — AOI는 그 지역 간선 범위")
    parser.add_argument("--start", type=date.fromisoformat, help="관측 기간 시작(YYYY-MM-DD)")
    parser.add_argument("--end", type=date.fromisoformat, help="관측 기간 끝(YYYY-MM-DD)")
    parser.add_argument("--max-cloud", type=float, default=50.0, help="장면 단위 구름 비율 상한(%%)")
    parser.add_argument("--min-clear", type=float, default=0.5, help="AOI 안 맑은 픽셀 비율 하한")
    parser.add_argument("--processing-version", help="처리 버전(기본 ndvi-s2-…-v1 / lst-l89-…-v1)")
    parser.add_argument("--tiles-dir", help="타일을 객체 저장소 대신 이 폴더에")
    parser.add_argument("--canopy", help="shade: CHMv2 수관 높이 GeoTIFF(EPSG:3857) 경로")
    parser.add_argument("--buildings", help="shade: 건물 윤곽·높이 gzip JSON 경로")
    parser.add_argument("--no-worldcover", action="store_true", help="shade: WorldCover 교차 확인 생략")
    parser.add_argument("--dry-run", action="store_true", help="shade: 계산·요약만, DB에 쓰지 않음")
    args = parser.parse_args(argv)

    if args.command == "shade":
        if not (args.region and args.canopy and args.buildings):
            parser.error("shade: --region·--canopy·--buildings 필요")
        shade_db = os.environ.get("DATABASE_URL")
        if not shade_db:
            parser.error("DATABASE_URL 필요")
        import psycopg

        from . import fetch as _fetch, shade_run

        with psycopg.connect(shade_db, autocommit=True) as conn, _fetch.gdal_env():
            out = shade_run.run_shade(
                conn,
                region_code=args.region,
                canopy_path=args.canopy,
                buildings_path=args.buildings,
                worldcover_url=None if args.no_worldcover else shade_run.WORLDCOVER_URL,
                dry_run=args.dry_run,
            )
        print(json.dumps(out, ensure_ascii=False, default=str))
        return 0 if out.get("status") == "SUCCEEDED" else 1

    if args.command == "dem":
        if not args.region:
            parser.error("dem: --region 필요")
        dem_db = os.environ.get("DATABASE_URL")
        if not dem_db:
            parser.error("DATABASE_URL 필요")
        import psycopg

        from . import dem_run, fetch as _fetch

        with psycopg.connect(dem_db, autocommit=True) as conn, _fetch.gdal_env():
            out = dem_run.run_dem(conn, region_code=args.region)
        print(json.dumps(out, ensure_ascii=False, default=str))
        return 0 if out.get("status") == "SUCCEEDED" else 1
    if args.metric not in ("NDVI", "LST"):
        parser.error("lst-ndvi: --metric NDVI 또는 LST 필요")
    if not (args.region and args.start and args.end):
        parser.error("lst-ndvi: --region·--start·--end 필요")
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        parser.error("DATABASE_URL 필요")

    import psycopg

    from . import fetch, landsat_lst, s2_ndvi
    from .store import DirStore, S3Store, TileStore

    store: TileStore = DirStore(args.tiles_dir) if args.tiles_dir else S3Store.from_env()
    run = s2_ndvi.run_ndvi if args.metric == "NDVI" else landsat_lst.run_lst
    with psycopg.connect(db_url, autocommit=True) as conn, fetch.gdal_env():
        result = run(
            conn,
            store,
            region_code=args.region,
            start=args.start,
            end=args.end,
            max_cloud=args.max_cloud,
            min_clear=args.min_clear,
            processing_version=args.processing_version,
        )
    print(json.dumps(result, ensure_ascii=False, default=str))
    return 0 if result.get("status") == "SUCCEEDED" else 1


if __name__ == "__main__":
    raise SystemExit(main())
