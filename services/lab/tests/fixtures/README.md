# Native SVG regression fixture

`kicad-10.0.8-native-schematic.svg.gz` preserves the complete KiCad 10.0.8 SVG from the actual `compact-schematic-inspection-01` native proof. Gzip uses a fixed zero timestamp; decompression must produce exactly 688,155 bytes with SHA-256 `35216293c08dcb5fc797f4007ba47e093fc90a96d9b17e7b4005d89f1ac3ae90`.

Its original XML declaration and W3C SVG 1.1 public DOCTYPE are unchanged. The regression test parses these real bytes with network access blocked, while API tests verify that serving/hash bindings preserve original SVG bytes. Custom external declarations, internal DTD subsets and entity declarations remain rejected.
