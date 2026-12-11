# Personal model example

`personal-demo.json` is the saved personal dataset and CNN used for the project demonstration. It contains 150 training records, 30 validation records, saved weights, and development history. Some earlier records store extracted features only; later records also store filtered waveform frames. It is personal calibration data, not a model validated across users.

Use **导入备份** on `/model.html` to restore it for the original setup. Other users should collect their own examples. The final-test split is empty. Run `node scripts/reproduce-validation.mjs /path/to/personal-demo.json` to replay the earlier 28/30 validation result without changing the file.

The personal JSON file is retained locally and excluded from Git. A fresh clone starts without personal calibration. Collect a new dataset or import a backup supplied by its owner.
