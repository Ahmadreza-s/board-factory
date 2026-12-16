# Simulation

Executed ideal-switch reference models, original decks, CSV traces and checks, plus full C grid/LV traces. Dense ngspice TSV audit/edge traces remain separate hash-indexed assets in trace-index.json to keep this archive within 96 MiB; physical inverter performance is not qualified.

Release revision: neo-reference-69b5e21e7fcdfb4d

Immutable input graph SHA-256: 69b5e21e7fcdfb4dd91de46daa7587144f97d6ee80ef87cf4950a9f8da647779

Original public datasheet PDF SHA-256: 5696ad8437a15cc1371237033d75aa95bab271f761e0c069165c9ac55fee48eb

Independent reference only. No canonical engine run/export approval, manufacturer internal-CAD claim, engineering sign-off, manufacturing readiness, physical test or grid-connection qualification is recorded.

The release/source-manifest.json anchor and release/DESIGN-BASIS.md saved-basis copy are included separately and identified in the delivery inventory. Native ZIP-container sources such as FreeCAD FCStd stay private; available exchange geometry and reproduction sources are explicit. Where the Design inventory explicitly includes controller Gerber/drill inspection candidates, their source-bound proof requires zero native findings and successful real exports. Those candidates do not record factory approval; CAM for unrouted or unqualified power boards stays private.

The included circuit CSV traces and full C grid/LV row traces are actual recorded data. Dense ngspice audit/interpolation and edge-window TSV.gz files are NOT inside this ZIP: only simulation/**/*.tsv.gz is excluded to preserve the fixed 96 MiB archive limit. Every such exact file remains an individually indexed public asset; trace-index.json records its path, byte count and SHA-256 for separate download under the same named, fresh-project browser consent. Full adaptive native traces remain private when declared, with original hashes and reproduction commands retained in the evidence reports. C supervisory, averaged-grid and averaged-LV results retain their separate scopes.

External ngspice trace inventory (not archive members):
- assets/simulation/cases/bridge-16v-derated/audit-waveform.tsv.gz · 1901090 bytes · SHA-256 fdc7bb18cb141826d8dc0f1b57baf4e4fd4b075f493baeab4ed419fdeb345e1a
- assets/simulation/cases/bridge-16v-derated/edge-waveform.tsv.gz · 346245 bytes · SHA-256 5d2d901917baef71f3aa97c772d5b92a42e10fca530edb664a249d15fbc73b9f
- assets/simulation/cases/bridge-220v-50hz-convergence-50ns/audit-waveform.tsv.gz · 1857825 bytes · SHA-256 37b7b0c505c09297a4cf4ffd17247b124c42f8703b0972c6802a220a30c5195a
- assets/simulation/cases/bridge-220v-50hz-convergence-50ns/edge-waveform.tsv.gz · 333973 bytes · SHA-256 1d77149bc898400798ebf6827030e4ce96dfb11e4e0b618102e6265437f2db8a
- assets/simulation/cases/bridge-220v-50hz/audit-waveform.tsv.gz · 1861655 bytes · SHA-256 ba2713a1fc7b8eb2f0654e8553b21c2ba7f6fac1d8c94c5900f381f38f3686ed
- assets/simulation/cases/bridge-220v-50hz/edge-waveform.tsv.gz · 334573 bytes · SHA-256 9d66ca41701623e384162da625ae63e2e792c1add70c210bc1b0a0e2bca305c0
- assets/simulation/cases/bridge-220v-60hz/audit-waveform.tsv.gz · 1558903 bytes · SHA-256 a10e10ee29df45470c310845c29ff3ac36b884a658b3ddc26fe23c242e706aa6
- assets/simulation/cases/bridge-220v-60hz/edge-waveform.tsv.gz · 333400 bytes · SHA-256 dea327d53e3cbb5da48eec984b07e7e307c91dae829785dcb081405d2990a013
- assets/simulation/cases/bridge-230v-50hz/audit-waveform.tsv.gz · 1863939 bytes · SHA-256 a79e940f152048fd6fdbf2a62a3187ef44c12b256fe46da6fa73f5fc49008b43
- assets/simulation/cases/bridge-230v-50hz/edge-waveform.tsv.gz · 334476 bytes · SHA-256 c886f9e56388cff55538ee3e624ba3915d7bc3968ab0ea2fd3a4887a8208f2ab
- assets/simulation/cases/bridge-230v-60hz/audit-waveform.tsv.gz · 1559002 bytes · SHA-256 5b5939d6a4cf60df8d7a8e11d8b09aac3541b95a5429f4ef2889ec985da9eda1
- assets/simulation/cases/bridge-230v-60hz/edge-waveform.tsv.gz · 332816 bytes · SHA-256 9333e5f42b0904425e7b7a7b325cb8ef3a81562e887384826d297354b518f41b
- assets/simulation/cases/bridge-240v-50hz/audit-waveform.tsv.gz · 1866433 bytes · SHA-256 08d1cf95ebe8e09095886b0d584736828aa179729ffad321ba74afa9e506cc3f
- assets/simulation/cases/bridge-240v-50hz/edge-waveform.tsv.gz · 332704 bytes · SHA-256 3edb9cc15a66ca80db64a50f9084ef67561c1f05b64276a9134e3fdb4d6801e8
- assets/simulation/cases/bridge-240v-60hz/audit-waveform.tsv.gz · 1561046 bytes · SHA-256 67f71578ea13a58d95b0bc876035899dfba526efba13411536b7cb29c6cda1b2
- assets/simulation/cases/bridge-240v-60hz/edge-waveform.tsv.gz · 336529 bytes · SHA-256 b09f97ac6909494d1316afc6a5e44e7f1e398290552bb4cd7e20671df78b4550
- assets/simulation/cases/bridge-external-inhibit/audit-waveform.tsv.gz · 1608930 bytes · SHA-256 1cce603924c58121038025bca95ae5a7d2475e1f7b6e2d554a9066ec6838ecc4
- assets/simulation/cases/bridge-external-inhibit/edge-waveform.tsv.gz · 372691 bytes · SHA-256 99f07939a338a2ba66f1bfcfd1ff84ed213400a6135f9c62eb96a0e3b8aff39d
- assets/simulation/cases/bridge-hot-ron-corner/audit-waveform.tsv.gz · 1873717 bytes · SHA-256 891c77107b8880bcfb73d75e3f7459f651feb6f0d4121f360d23b880bcad244c
- assets/simulation/cases/bridge-hot-ron-corner/edge-waveform.tsv.gz · 332167 bytes · SHA-256 dcc210edb69a61540243e0fcf7466fae32033fe0af082121ad82b322994c310b
- assets/simulation/cases/bridge-power-step/audit-waveform.tsv.gz · 3773008 bytes · SHA-256 2160c840edecfdcf2bff5c1e6fcf6c1e3c555455723848eb6fab9400ccb01dc7
- assets/simulation/cases/bridge-power-step/edge-waveform.tsv.gz · 337854 bytes · SHA-256 125beeec7a38c1c69d0182655911245abb5186a15a3462ef6df1f81a7999b593
- assets/simulation/cases/lcl-passive-ac/audit-waveform.tsv.gz · 17708 bytes · SHA-256 7caddd21707767d75931c85fc135f1a87c930ce711e664bfff19e0f7302be1d0
- assets/simulation/cases/mppt-16v-cold-inhibit/audit-waveform.tsv.gz · 47189 bytes · SHA-256 9efd3caa9a0d12c85f4b48ac34c19e57c167b5c2f339e17660e1471a18b236ac
- assets/simulation/cases/mppt-16v-cold-inhibit/edge-waveform.tsv.gz · 5734 bytes · SHA-256 15f2f92cb5c21c71d79dcecddedbef4e7432d19fa593fa0bfa90d41f6c803dbe
- assets/simulation/cases/mppt-16v/audit-waveform.tsv.gz · 51037 bytes · SHA-256 9da4ed66050a1e7e10ee67c24bbc5edae7b25438a383f63dcab6b6096ab78d79
- assets/simulation/cases/mppt-16v/edge-waveform.tsv.gz · 9209 bytes · SHA-256 71274efc0f0d2ff0eb1fc6072ecfa6f7c0c0a59c72e3cbe7243accee81f4bd9f
- assets/simulation/cases/mppt-20v/audit-waveform.tsv.gz · 51707 bytes · SHA-256 1e583760ed163b9a98e365acb58f214d802df6a480011a0f193cd8d963850a6f
- assets/simulation/cases/mppt-20v/edge-waveform.tsv.gz · 9206 bytes · SHA-256 4b3e36c8e9025fa6e4fd8c39eaf614b84edfbc208f91e121dc0b5d1f335ac794
- assets/simulation/cases/mppt-30v/audit-waveform.tsv.gz · 50406 bytes · SHA-256 7128570bde7dc21fa780ee46700c95c155397041f07cb0894f69defb298aab57
- assets/simulation/cases/mppt-30v/edge-waveform.tsv.gz · 9199 bytes · SHA-256 689dc5c2a21e5c77762c388956a01fbb02d4023e3ef10f2ccabfeb8e1de9ffa2
- assets/simulation/cases/mppt-40v/audit-waveform.tsv.gz · 217375 bytes · SHA-256 50c5bd1f88a77dda417d04632699044d7e08d999c581bac723f869e1e414b32d
- assets/simulation/cases/mppt-40v/edge-waveform.tsv.gz · 18092 bytes · SHA-256 2bea5133f62f1b6a69889c0029a42ce61709e0df02ef17c7c48b3847d69474cb
- assets/simulation/cases/mppt-55v/audit-waveform.tsv.gz · 213043 bytes · SHA-256 205d621a5b093e21e3d3f5aa5c87e3e9ad15fb7865b306b7fa114d275c3785b9
- assets/simulation/cases/mppt-55v/edge-waveform.tsv.gz · 17863 bytes · SHA-256 463437b4deeacecdef4b710537a46e33c9a5686add8c3219ede39898c7cd9062
- assets/simulation/cases/mppt-disabled-gate-fault/audit-waveform.tsv.gz · 48715 bytes · SHA-256 a83b47a82254958317efc578800693a82547b9d49c1daa087be82928c9fd344f
- assets/simulation/cases/mppt-disabled-gate-fault/edge-waveform.tsv.gz · 6143 bytes · SHA-256 d3ac452c34059baf0f691ddb06c5de4a4f3e12ebc8532f19550b84b362241169
- assets/simulation/cases/mppt-four-mismatched/audit-waveform.tsv.gz · 839130 bytes · SHA-256 1498b72117837c629dcf30f9310f0d6241b1a79a3d8ae1e01de0a2dc3ad27855
- assets/simulation/cases/mppt-four-mismatched/edge-waveform.tsv.gz · 78243 bytes · SHA-256 b7b14d5eb68f2cf5eeb4f3373a9f76fe9711e5e99dfee13a73b49b86b28a8803
- assets/simulation/cases/psfb-high-lv-hot-low-load-step/audit-waveform.tsv.gz · 10999830 bytes · SHA-256 99d20476edbcff18c2953f62c1ad39d9bc808202cb0d6f1839e07f2b38380d35
- assets/simulation/cases/psfb-high-lv-hot-low-load-step/edge-stress.tsv.gz · 66599 bytes · SHA-256 435181e21d65ffc4de1e04be38c7ced5da87461830a12872935338f044ca1cae
- assets/simulation/cases/psfb-high-lv-hot-low-load-step/edge-waveform.tsv.gz · 54117 bytes · SHA-256 804c2209b39ea022dfb175dd9dc913b43f71766ea5248624d0596fae5d60e886
- assets/simulation/cases/psfb-hot-ron-corner/audit-waveform.tsv.gz · 1096411 bytes · SHA-256 0d6b5c048388a5af43787da681bfda426751afc3655b0ce74a055ec7beb0844a
- assets/simulation/cases/psfb-hot-ron-corner/edge-stress.tsv.gz · 54262 bytes · SHA-256 59b658a252c0d6474e9377f5797dbde71485dc103b8be22a244af982d3f1aeaf
- assets/simulation/cases/psfb-hot-ron-corner/edge-waveform.tsv.gz · 54147 bytes · SHA-256 49c8006c00750a7f08e7c4fc3222d3585704237355cec041fcef6ad5c558b8df
- assets/simulation/cases/psfb-leakage-fault/audit-waveform.tsv.gz · 1009727 bytes · SHA-256 b22e90f91681710e3d9c3dee15f84e7951458c232efd083dc1a090115665222b
- assets/simulation/cases/psfb-leakage-fault/edge-stress.tsv.gz · 59340 bytes · SHA-256 c83f2e97818fbab2de296abd611ab8311178e41174286d15c09b6ccc6ab05920
- assets/simulation/cases/psfb-leakage-fault/edge-waveform.tsv.gz · 59364 bytes · SHA-256 8a704ac385d2a8e1278c9607956407b3b9be3de04eb76213cee04d65bad488e4
- assets/simulation/cases/psfb-load-step/audit-waveform.tsv.gz · 11018064 bytes · SHA-256 72d38e2af3714cd241d95d141356a401d3b1f61dedb2342b3d5676fb44a33890
- assets/simulation/cases/psfb-load-step/edge-stress.tsv.gz · 68175 bytes · SHA-256 eb46172f695d702dff05c2069a8545992e27768bf6aa06cb4775f2205d2c9f19
- assets/simulation/cases/psfb-load-step/edge-waveform.tsv.gz · 57206 bytes · SHA-256 b16a80a39876d89e67c566563fcb9a424c2fc9aa57799bf6a8044eb11d487913
- assets/simulation/cases/psfb-lv-77p4v/audit-waveform.tsv.gz · 1102567 bytes · SHA-256 b943851d11eea325537673701302b71f4c7fff74fc34ec0b08297a5275817a8c
- assets/simulation/cases/psfb-lv-77p4v/edge-stress.tsv.gz · 57414 bytes · SHA-256 7b1e40984c99635b4b6ac44189d8d11ba8439a8d8d5d05dbf2a2069bd2aaa954
- assets/simulation/cases/psfb-lv-77p4v/edge-waveform.tsv.gz · 58728 bytes · SHA-256 65e8d63afa9fe580bd34d58e9eb039b91b156acdbd6a0d791dbe672e23673495
- assets/simulation/cases/psfb-lv-80v/audit-waveform.tsv.gz · 1099803 bytes · SHA-256 7bb9618cdbc4e5bc8d1d91951635e0e67697cb0ff1f3008c97e889912aa53376
- assets/simulation/cases/psfb-lv-80v/edge-stress.tsv.gz · 55990 bytes · SHA-256 37bb10e900cc1b9f5bc833592610ede2571796fc0dcd69c3f4b5eab6df6e183a
- assets/simulation/cases/psfb-lv-80v/edge-waveform.tsv.gz · 56398 bytes · SHA-256 6ffb05c9fd4b5a4a732d9e5a792608d4f334577016679d3be1e52d44561d230b
- assets/simulation/cases/psfb-lv-82p6v/audit-waveform.tsv.gz · 1100196 bytes · SHA-256 35473eee997528ceae7f1a6516e7fdc0d71a74c18dd7b40e8283621774f221db
- assets/simulation/cases/psfb-lv-82p6v/edge-stress.tsv.gz · 56082 bytes · SHA-256 81a92678f4018c7170c9ab8550d418294fd4dc9fadc7df5d2c78242ab6270169
- assets/simulation/cases/psfb-lv-82p6v/edge-waveform.tsv.gz · 57153 bytes · SHA-256 4d97d4e58edd93239096b8e64f82a46d3a010ef1532cf37bb3f905cb39b831cc
- assets/simulation/cases/psfb-rectifier-c-sensitivity-high/audit-waveform.tsv.gz · 1100529 bytes · SHA-256 bfcc29ddb6569aae9ed746ba05b3d2ca905b80596294851d1dd85d648f804b1b
- assets/simulation/cases/psfb-rectifier-c-sensitivity-high/edge-stress.tsv.gz · 55587 bytes · SHA-256 8af01f6311bc0e771ddfcca98307b33d1538e197daf9fa534e6b22432cc6a881
- assets/simulation/cases/psfb-rectifier-c-sensitivity-high/edge-waveform.tsv.gz · 56269 bytes · SHA-256 467485be4b2b3b025c0092c70ae25f53d2afa332c260064bb9226506744d45a4
- assets/simulation/cases/psfb-rectifier-c-sensitivity-low/audit-waveform.tsv.gz · 1095447 bytes · SHA-256 800fd7908ac9e71cab858d5ee57aa67738db4faa04afb0e4ebdc965d955934c7
- assets/simulation/cases/psfb-rectifier-c-sensitivity-low/edge-stress.tsv.gz · 54891 bytes · SHA-256 07d5ca4c6f2f7b8799e0a5339fc16b2b44ee1768e1d07609d47ddbb5474ffcd0
- assets/simulation/cases/psfb-rectifier-c-sensitivity-low/edge-waveform.tsv.gz · 53948 bytes · SHA-256 8d7a8b6dde2beb71e3aa31f4eb81e47480039bff5cbc83b85c70919f52878787
- assets/simulation/cases/psfb-snubber-1n/audit-waveform.tsv.gz · 1102448 bytes · SHA-256 46e38ef7b6bce8b29a0ae8be74ff854d33e2e3ca767e5cfce3b37ddf40531e7e
- assets/simulation/cases/psfb-snubber-1n/edge-stress.tsv.gz · 53628 bytes · SHA-256 2ea422c6be10b66b87af2589ac47fab972ce99855d1e73dce96ec58d9cd75882
- assets/simulation/cases/psfb-snubber-1n/edge-waveform.tsv.gz · 53638 bytes · SHA-256 e9f93ed533cadd62b49b6b12059c3c31381c78353e96ab3a62892146c084d672
- assets/simulation/cases/psfb-snubber-2p2n/audit-waveform.tsv.gz · 1105013 bytes · SHA-256 f0f7250a8e4f42f4db93c97098591558a5988b8576445d184fc765b297c50b6c
- assets/simulation/cases/psfb-snubber-2p2n/edge-stress.tsv.gz · 52986 bytes · SHA-256 8e68f1be9e27795274285a1cb84f432d4529f722f79bdea63532f3ae81e10af7
- assets/simulation/cases/psfb-snubber-2p2n/edge-waveform.tsv.gz · 53445 bytes · SHA-256 afbc687a01a4d751987c10a1c6e66894e87eae8e79b67dcfd75e3c4cae13d272
- assets/simulation/cases/psfb-snubber-330r-1n/audit-waveform.tsv.gz · 1099647 bytes · SHA-256 3fe4320098f971b061f209ea6e5599f3f4d99db83aafc5832d17db9d14803e0d
- assets/simulation/cases/psfb-snubber-330r-1n/edge-stress.tsv.gz · 54410 bytes · SHA-256 c6f315b379caaab9039785a0f93084faeecf70006ce6d6085aa19d0c59896c60
- assets/simulation/cases/psfb-snubber-330r-1n/edge-waveform.tsv.gz · 54062 bytes · SHA-256 f42a7e739b656054dc3dae9dd412cb1d496952c169d09a80a34715f8d734e8dd
- assets/simulation/cases/psfb-snubber-470p/audit-waveform.tsv.gz · 1098626 bytes · SHA-256 fb4adb0247f792492896d502182b6a810bee15edf8ab18f5757158bf2a3360e2
- assets/simulation/cases/psfb-snubber-470p/edge-stress.tsv.gz · 58722 bytes · SHA-256 f420e5248acc6d0976b03e1d2984c887908965744d9726a6e35d4e7b5b24c538
- assets/simulation/cases/psfb-snubber-470p/edge-waveform.tsv.gz · 59080 bytes · SHA-256 b0b46781bdf604677f83c3c06775c4df2e7a0a87ad24cda0811f690a8d936b2e
- assets/simulation/cases/psfb-snubber-baseline/audit-waveform.tsv.gz · 1101837 bytes · SHA-256 5bef7dc7add2648d6f6b02d9812f40a7d52c423a116ee257aa5957a6dffbbc37
- assets/simulation/cases/psfb-snubber-baseline/edge-stress.tsv.gz · 59148 bytes · SHA-256 69a44973eca1dafe97a217cbb2fddfaf8b5aec608d745fd10a716117bde1025b
- assets/simulation/cases/psfb-snubber-baseline/edge-waveform.tsv.gz · 59621 bytes · SHA-256 bbbeec774e4acd4810a6a7ee746ea2565d51a4719ccddf9bdabfc7c9f3d1a176
- assets/simulation/cases/psfb-tolerance-rhi-chi/audit-waveform.tsv.gz · 1097345 bytes · SHA-256 5efc0f4c5d6c929802011a5005cc813e8ff17d3647d9790eaa40374689f78dc7
- assets/simulation/cases/psfb-tolerance-rhi-chi/edge-stress.tsv.gz · 51976 bytes · SHA-256 8024b4cc074c102988707533e41fe2fbaeb9df90403b1c4dd549edd145456aa4
- assets/simulation/cases/psfb-tolerance-rhi-chi/edge-waveform.tsv.gz · 53920 bytes · SHA-256 4b4d07d36580bbbf1234b0fce055c91e9651f3f87e4b07b30685bb2315c95830
- assets/simulation/cases/psfb-tolerance-rhi-clo/audit-waveform.tsv.gz · 1097243 bytes · SHA-256 be125f04e42ba9a0a76dc6f12249ee3af9df2356aad953c99f0b5a0bf3fb64d7
- assets/simulation/cases/psfb-tolerance-rhi-clo/edge-stress.tsv.gz · 55261 bytes · SHA-256 2fa234aaeb35dca96137bf6c8358ee7454137f30e029d7b0beafd5e934fdc929
- assets/simulation/cases/psfb-tolerance-rhi-clo/edge-waveform.tsv.gz · 55199 bytes · SHA-256 ec00867a0644fbc2f4abc1659745cc3e62494b9979017cb1edf5e4fa0a863e93
- assets/simulation/cases/psfb-tolerance-rlo-chi/audit-waveform.tsv.gz · 1099697 bytes · SHA-256 3d5afdbe514c84ebe9c448f6635827f80a4da021acec049e0ceedcb183420240
- assets/simulation/cases/psfb-tolerance-rlo-chi/edge-stress.tsv.gz · 54323 bytes · SHA-256 e486ca7c81396eeb6a606828ad507557fa3acf89d99858daff18079e8241e2ac
- assets/simulation/cases/psfb-tolerance-rlo-chi/edge-waveform.tsv.gz · 54207 bytes · SHA-256 6310443b2dc022449e8b35a2c6f5c54fb34722019a7a3cfbcee128d95cc779f0
- assets/simulation/cases/psfb-tolerance-rlo-clo/audit-waveform.tsv.gz · 1099713 bytes · SHA-256 019ce7782c3c4cfa6063d758b447ee3d21b056c9b3da837c93d5c942183ce9b9
- assets/simulation/cases/psfb-tolerance-rlo-clo/edge-stress.tsv.gz · 55477 bytes · SHA-256 91a8667687f6a8b59ff78c15618b744f30f30992423c9f9ff4a13d8d606163ce
- assets/simulation/cases/psfb-tolerance-rlo-clo/edge-waveform.tsv.gz · 55764 bytes · SHA-256 9b007f806ace33da77a242273b53ac098e8008b65d666cee9374e3667db2631c

C software-in-loop replay requires the exact source checkout and the compiler/toolchain recorded in each report; this ZIP is not a self-contained C replay environment. Firmware C sources/build evidence belong to Test / Debug. Source branch: https://github.com/Ahmadreza-s/board-factory/tree/studio-consistency . The final source commit is recorded in the accompanying English release report, outside this immutable source graph.

Runner `scripts/lab/neo-reference-sil.py` · recorded SHA-256 `7fdbe306748ad94d83c6c51bc02c08b0f08247ff20d14b2de3cfc200f06e0de4` · report `control-sil/report.json`. From the exact source checkout, reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-sil.py`; verify existing canonical outputs with `.venv-engineering/bin/python scripts/lab/neo-reference-sil.py --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite.

Runner `scripts/lab/neo-reference-grid-sil.py` · recorded SHA-256 `3293288dbc8130d9d7746f3bf76741cdee5958c9e3ba194e0634ead619b7f443` · report `grid-sil/report.json`. From the exact source checkout, reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-grid-sil.py`; verify existing canonical outputs with `.venv-engineering/bin/python scripts/lab/neo-reference-grid-sil.py --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite.

Runner `scripts/lab/neo-reference-lv-sil.py` · recorded SHA-256 `e2e91544b62a56986a3db6531c64beb6ba26810f1936174d0112bff5def08e5f` · report `lv-sil/report.json`. From the exact source checkout, reproduce with `.venv-engineering/bin/python scripts/lab/neo-reference-lv-sil.py`; verify existing canonical outputs with `.venv-engineering/bin/python scripts/lab/neo-reference-lv-sil.py --check`. These are reproduction instructions, not a claim that the release assembler executed the C suite.
