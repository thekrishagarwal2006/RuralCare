#!/usr/bin/env bash
set -euo pipefail

mkdir -p osrm_data
cd osrm_data

if [ ! -f "maharashtra-latest.osm.pbf" ]; then
  echo "Downloading Maharashtra OpenStreetMap extract from Geofabrik..."
  curl -L -o maharashtra-latest.osm.pbf https://download.geofabrik.de/asia/india/maharashtra-latest.osm.pbf
fi

echo "Extracting driving road network for OSRM..."
docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend osrm-extract -p /opt/car.lua /data/maharashtra-latest.osm.pbf

echo "Partitioning & customizing MLD graph..."
docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend osrm-partition /data/maharashtra-latest.osrm
docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend osrm-customize /data/maharashtra-latest.osrm

echo "OSRM Maharashtra dataset ready inside ./osrm_data"
