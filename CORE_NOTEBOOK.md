# Core notebook reference

The project is based on `notebooks/Github1(5)_updated.ipynb`, the copy of the user's provided notebook. That notebook remains the central reference for the dataset fields, exploratory sales views, feature engineering, model comparison, holdout evaluation, model selection, and recursive forecast logic.

The FastAPI backend makes the workflow usable outside Jupyter and avoids the notebook's machine-specific CSV path. The frontend calls the API for data summaries, filtered history, model comparison, forecast results, and CSV exports. Keep the core notebook with the project when sharing it; the backend implementation is an app-ready adaptation of its workflow.
