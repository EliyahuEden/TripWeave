"""Build the bundled city index from the GeoNames cities500, admin1 and country extracts."""

import argparse
import gzip
from pathlib import Path
from zipfile import ZipFile


def build(archive: Path, admin1: Path, countries: Path, output: Path) -> int:
    regions = {columns[0]: columns[1] for line in admin1.read_text(encoding="utf-8").splitlines()
               if len(columns := line.split("\t")) >= 2}
    country_names = {columns[0]: columns[4] for line in countries.read_text(encoding="utf-8").splitlines()
                     if not line.startswith("#") and len(columns := line.split("\t")) >= 5}
    output.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with ZipFile(archive) as data, data.open("cities500.txt") as source, output.open("wb") as target:
        with gzip.GzipFile(fileobj=target, filename="", mode="wb", mtime=0) as compressed:
            for line in source:
                city = line.decode("utf-8").rstrip("\r\n").split("\t")
                if len(city) != 19 or city[6] != "P" or not city[17] or not city[1] or not city[8]:
                    continue
                fields = (city[0], city[1], city[2] if city[2] != city[1] else "", city[8],
                          regions.get(f"{city[8]}.{city[10]}", ""), country_names.get(city[8], city[8]),
                          city[17], city[14], city[4], city[5])
                compressed.write(("\t".join(fields) + "\n").encode("utf-8"))
                count += 1
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "admin1", "countries", "output"):
        parser.add_argument(name, type=Path)
    print(f"Wrote {build(**vars(parser.parse_args()))} cities")
