from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal, Optional

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent

# Fallback column order, only used if an old-style model file has no feature list.
DEFAULT_FEATURES = [
    "person_age", "person_income", "person_home_ownership", "person_emp_length",
    "loan_intent", "loan_grade", "loan_amnt", "loan_int_rate",
    "loan_percent_income", "cb_person_default_on_file", "cb_person_cred_hist_length",
]

ml = {}  # holds the model, threshold and settings while the server runs


@asynccontextmanager
async def lifespan(app: FastAPI):
    artifacts = joblib.load(BASE_DIR / "credit_risk_artifacts.pkl")

    if isinstance(artifacts, dict):
        # New format: saved by the clean notebook (Step 13)
        ml["model"] = artifacts["model"]
        ml["threshold"] = float(artifacts["threshold"])
        ml["features"] = list(artifacts["features"])
        ml["use_lender_fields"] = bool(artifacts.get("use_lender_fields", True))
        ml["model_name"] = artifacts.get("model_name", "XGBoost")
    else:
        # Old format: the file is the model itself, the threshold is in a second file
        ml["model"] = artifacts
        ml["threshold"] = float(joblib.load(BASE_DIR / "best_threshold.pkl"))
        ml["features"] = list(getattr(artifacts, "feature_names_in_", DEFAULT_FEATURES))
        ml["use_lender_fields"] = "loan_grade" in ml["features"]
        ml["model_name"] = "XGBoost"

    yield  # the server runs while we are paused here

    ml.clear()


app = FastAPI(title="Credit Risk API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


# The inputs the user provides. Literal[...] and Field(...) reject impossible values automatically.
class LoanApplication(BaseModel):
    person_age: int = Field(ge=18, le=100)
    person_income: float = Field(gt=0, le=1_000_000)
    person_home_ownership: Literal["RENT", "OWN", "MORTGAGE", "OTHER"]
    person_emp_length: float = Field(ge=0, le=60)
    loan_intent: Literal["EDUCATION", "MEDICAL", "VENTURE", "PERSONAL",
                         "DEBTCONSOLIDATION", "HOMEIMPROVEMENT"]
    loan_amnt: float = Field(gt=0)
    loan_percent_income: float = Field(ge=0, le=1.5)
    cb_person_default_on_file: Literal["Y", "N"]
    cb_person_cred_hist_length: int = Field(ge=0, le=60)
    # Only needed when the model was trained WITH the lender-assigned columns
    loan_grade: Optional[Literal["A", "B", "C", "D", "E", "F", "G"]] = None
    loan_int_rate: Optional[float] = Field(default=None, ge=0, le=40)


@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": "model" in ml}


# The web page asks for this first, so it knows which fields to show and where the flag line is.
@app.get("/api/meta")
def meta():
    return {
        "use_lender_fields": ml["use_lender_fields"],
        "threshold": ml["threshold"],
        "model_name": ml["model_name"],
    }


@app.post("/predict")
def predict(data: LoanApplication):
    row = data.model_dump()
    if ml["use_lender_fields"] and (row["loan_grade"] is None or row["loan_int_rate"] is None):
        raise HTTPException(
            status_code=422,
            detail="This model needs loan_grade and loan_int_rate.",
        )

    input_df = pd.DataFrame([row]).reindex(columns=ml["features"])

    probability = float(ml["model"].predict_proba(input_df)[0, 1])
    prediction = int(probability >= ml["threshold"])

    return {
        "default_probability": round(probability, 4),
        "default_prediction": prediction,
        "threshold": round(ml["threshold"], 4),
        "Result": "High Risk" if prediction == 1 else "Low Risk",
    }


# Must stay LAST, otherwise it would swallow the routes above.
app.mount("/", StaticFiles(directory=BASE_DIR / "static", html=True), name="static")
