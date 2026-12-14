"""Export the fixed ADS circuit's 2-port dataset using the vendor Python adapter."""

import math
import platform
from pathlib import Path

from keysight.ads import dataset


PARAMETERS = ("S[1,1]", "S[2,1]", "S[1,2]", "S[2,2]")


def main():
    source = dataset.open(Path("bf_series_rl.ds"))
    candidates = list(source.find_varblocks_with_var_name("S[2,1]"))
    if len(candidates) != 1:
        raise ValueError("Expected one ADS S-parameter dataset block")
    frame = candidates[0].to_dataframe().reset_index()
    if not {"freq", *PARAMETERS}.issubset(frame.columns) or len(frame) != 10:
        raise ValueError("ADS dataset does not contain the fixed two-port sweep")
    rows = ["# Hz S RI R 50"]
    for row in frame[["freq", *PARAMETERS]].itertuples(index=False, name=None):
        frequency = float(row[0])
        values = [complex(value) for value in row[1:]]
        pairs = [part for value in values for part in (value.real, value.imag)]
        if not all(map(math.isfinite, [frequency, *pairs])):
            raise ValueError("ADS dataset contains a nonfinite value")
        rows.append(" ".join(f"{value:.16g}" for value in [frequency, *pairs]))
    Path("native-trace.s2p").write_text("\n".join(rows) + "\n", encoding="ascii")
    Path("engine-version.txt").write_text(
        f"ADS dataset adapter Python {platform.python_version()}\n", encoding="ascii"
    )


if __name__ == "__main__":
    main()
