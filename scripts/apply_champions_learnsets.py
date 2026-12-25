#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PokeAPI CSV の Champions 習得表を、champout の現行マスターで上書きする。

PokeAPI の version_group 32 は M-B までの習得しか無い。
M-C / M-D とバランス調整後の習得は projectpokemon/champout の
masterdata（ゲーム v1.3.0）を正とする。
"""
from __future__ import annotations

import csv
import json
import shutil
import sys
from collections import defaultdict
from pathlib import Path

CHAMPIONS_VG = "32"
TRAIN_METHOD = "12"


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def map_champout_forms(csv_dir: Path, personal: list[dict]) -> dict[str, int]:
    pokemon_rows = read_csv(csv_dir / "pokemon.csv")
    form_rows = read_csv(csv_dir / "pokemon_forms.csv")
    stat_rows = read_csv(csv_dir / "pokemon_stats.csv")

    ident = {int(r["id"]): r["identifier"] for r in pokemon_rows}
    species_pids: dict[int, list[int]] = defaultdict(list)
    for row in pokemon_rows:
        species_pids[int(row["species_id"])].append(int(row["id"]))

    stats: dict[int, dict[int, int]] = defaultdict(dict)
    for row in stat_rows:
        stats[int(row["pokemon_id"])][int(row["stat_id"])] = int(row["base_stat"])

    mega: set[int] = set()
    skip: set[int] = set()
    form_order: dict[int, int] = {}
    for row in form_rows:
        pid = int(row["pokemon_id"])
        form_order[pid] = int(row.get("form_order") or 0)
        ident_s = row.get("identifier") or ""
        form_ident = row.get("form_identifier") or ""
        if row.get("is_mega") == "1":
            mega.add(pid)
        if "gmax" in ident_s or "totem" in ident_s or "gmax" in form_ident:
            skip.add(pid)

    def api_stats(pid: int) -> tuple[int | None, ...]:
        s = stats[pid]
        return (s.get(1), s.get(2), s.get(3), s.get(4), s.get(5), s.get(6))

    mapping: dict[str, int] = {}
    problems: list[str] = []
    for entry in personal:
        sid = int(entry["no"])
        fo = int(entry["fo"])
        champ_stats = (
            int(entry["hp"]),
            int(entry["atk"]),
            int(entry["def"]),
            int(entry["spatk"]),
            int(entry["spdef"]),
            int(entry["agi"]),
        )
        pool = [
            pid
            for pid in species_pids[sid]
            if pid not in skip and api_stats(pid) == champ_stats
        ]
        if str(entry.get("ff") or "").startswith("5"):
            mega_pool = [pid for pid in pool if pid in mega]
            if mega_pool:
                pool = mega_pool
        elif pool and all(pid in mega for pid in pool):
            pass
        else:
            non_mega = [pid for pid in pool if pid not in mega]
            if non_mega:
                pool = non_mega

        if len(pool) > 1:
            ordered = [pid for pid in pool if form_order.get(pid) == fo + 1]
            if len(ordered) == 1:
                pool = ordered
        if len(pool) != 1:
            problems.append(f"{entry['id']} -> {[ident.get(pid, pid) for pid in pool]}")
            continue
        mapping[entry["id"]] = pool[0]

    if problems:
        print("ERROR: champout form mapping failed:", file=sys.stderr)
        for line in problems:
            print(" ", line, file=sys.stderr)
        sys.exit(1)
    return mapping


def main() -> None:
    if len(sys.argv) != 4:
        print(
            "usage: apply_champions_learnsets.py <pokeapi_csv_dir> <champout_masterdata_dir> <out_csv_dir>",
            file=sys.stderr,
        )
        sys.exit(1)

    src = Path(sys.argv[1])
    champ = Path(sys.argv[2])
    out = Path(sys.argv[3])
    if not (src / "pokemon_moves.csv").is_file():
        print(f"ERROR: missing {src / 'pokemon_moves.csv'}", file=sys.stderr)
        sys.exit(1)

    if out.resolve() != src.resolve():
        if out.exists():
            shutil.rmtree(out)
        shutil.copytree(src, out)

    personal = load_json(champ / "personal.json")
    learn_rows = load_json(champ / "waza_learn.json")
    waza_rows = load_json(champ / "waza.json")
    available = {int(w["id"]) for w in waza_rows if str(w.get("available")) == "1"}
    learn = {
        row["id"]: [int(x) for x in row["waza"].split(",") if x]
        for row in learn_rows
    }
    mapping = map_champout_forms(out, personal)

    new_rows: list[dict[str, str]] = []
    missing_learn = []
    for champ_id, pid in sorted(mapping.items(), key=lambda kv: kv[1]):
        moves = [mid for mid in learn.get(champ_id, []) if mid in available]
        if not moves:
            missing_learn.append(champ_id)
            continue
        for mid in moves:
            new_rows.append(
                {
                    "pokemon_id": str(pid),
                    "version_group_id": CHAMPIONS_VG,
                    "move_id": str(mid),
                    "pokemon_move_method_id": TRAIN_METHOD,
                    "level": "0",
                    "order": "",
                    "enhancement_level": "",
                }
            )

    moves_path = out / "pokemon_moves.csv"
    with moves_path.open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        kept = [row for row in reader if row["version_group_id"] != CHAMPIONS_VG]
    if not fieldnames:
        print("ERROR: pokemon_moves.csv has no header", file=sys.stderr)
        sys.exit(1)

    with moves_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(kept)
        writer.writerows(new_rows)

    pids = {int(row["pokemon_id"]) for row in new_rows}
    print(f"mapped forms: {len(mapping)}")
    print(f"champions pokemon with learnsets: {len(pids)}")
    print(f"champions learnset rows: {len(new_rows)}")
    if missing_learn:
        print("WARN: no available learnset:", ", ".join(missing_learn))


if __name__ == "__main__":
    main()
