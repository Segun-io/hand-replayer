# Where the real fixtures come from

These hands were copied unchanged, one hand each, from FPDB's public
PokerStars regression files
(https://github.com/jejellyroll-fr/fpdb-3/tree/development/regression-test-files,
commit `f533e295f79e50f5479f10fb313a694e0b8eb0a9`). Each has a tournament
player who is sitting out, is put all in by a forced post, and is then
written as folding (issue #37, finding R16 on PR #30).

| Fixture | Hand | FPDB file |
| --- | --- | --- |
| `real_2010_mtt_allin_ante_folds.txt` | `47656382023` | `tour/Stars/Flop/NLHE-USD-MTT-1-KO.201008.txt` |
| `real_2010_mtt_allin_bb_folds.txt` | `16652117062` | `tour/Stars/Flop/NLHE-FPP-MTT-1r-201005.AllinLotsRebuy.txt` |
| `real_2012_stt_allin_bb_folds.txt` | `75726253875` | `tour/Stars/Flop/NLHE-play-STT-2000.201202.allin.blind.txt` |
