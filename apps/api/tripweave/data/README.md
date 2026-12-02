# Bundled destination index

The compressed city index contains 237,587 populated-place records derived from the GeoNames `cities500` extract, administrative region names and country metadata. TripWeave retains the identifier, names, country, region, population for result ordering, coordinates and time zone. It uses this copy locally for city lookup. Some small or newly named places may be absent. [GeoNames](https://www.geonames.org/export/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

To refresh it, download `cities500.zip`, `admin1CodesASCII.txt` and `countryInfo.txt` from the GeoNames dump directory. Run the following from the repository root. [GeoNames source files](https://download.geonames.org/export/dump/)

```shell
python apps/api/scripts/build_city_index.py cities500.zip admin1CodesASCII.txt countryInfo.txt apps/api/tripweave/data/cities.tsv.gz
```
