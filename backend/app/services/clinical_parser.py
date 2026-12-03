import json
import os
from abc import ABC, abstractmethod
from typing import Dict, Any
import httpx


class ClinicalParserInterface(ABC):
    @abstractmethod
    def parse_symptoms(self, symptoms_text: str, vitals: Dict[str, Any]) -> Dict[str, Any]:
        """Parses clinical symptoms and vitals to extract required resources and emergency severity."""
        pass


class RuleBasedClinicalParser(ClinicalParserInterface):
    """Deterministic rule-based clinical parser service."""

    def parse_symptoms(self, symptoms_text: str, vitals: Dict[str, Any]) -> Dict[str, Any]:
        text_lower = (symptoms_text or "").lower()
        spo2 = vitals.get("spo2")
        heart_rate = vitals.get("heart_rate")

        requires_icu = False
        requires_ventilator = False
        requires_oxygen = False
        requires_emergency_physician = True
        specialist_type = None
        priority = "URGENT"
        emergency_type = "General Emergency"

        if any(term in text_lower for term in ["breath", "respiratory", "spo2", "chest pain", "gasping", "hypoxia"]):
            emergency_type = "Acute Respiratory Distress"
            requires_oxygen = True
            if spo2 and spo2 < 85:
                requires_icu = True
                requires_ventilator = True
                priority = "CRITICAL"
            elif spo2 and spo2 < 90:
                requires_icu = True
                priority = "HIGH"
            specialist_type = "Pulmonologist / Intensive Care"
        elif any(term in text_lower for term in ["cardiac", "heart attack", "angina", "cardiac arrest", "mi"]):
            emergency_type = "Cardiac Emergency"
            requires_icu = True
            requires_oxygen = True
            priority = "CRITICAL"
            specialist_type = "Cardiologist"
        elif any(term in text_lower for term in ["accident", "trauma", "bleeding", "fracture", "head injury", "hemorrhage"]):
            emergency_type = "Major Trauma"
            requires_icu = True
            priority = "CRITICAL"
            specialist_type = "Orthopedic / General Surgeon"
        elif any(term in text_lower for term in ["stroke", "seizure", "unconscious", "paralysis", "slurred"]):
            emergency_type = "Neurological Crisis"
            requires_icu = True
            priority = "CRITICAL"
            specialist_type = "Neurologist"

        if spo2 and spo2 < 88:
            requires_icu = True
            requires_oxygen = True
            requires_ventilator = True
            priority = "CRITICAL"
        if heart_rate and (heart_rate > 130 or heart_rate < 45):
            requires_icu = True
            priority = "CRITICAL"

        return {
            "emergency_type": emergency_type,
            "priority": priority,
            "requires_icu": requires_icu,
            "requires_ventilator": requires_ventilator,
            "requires_oxygen": requires_oxygen,
            "requires_emergency_physician": requires_emergency_physician,
            "specialist_type": specialist_type,
            "parser_mode": "RULE_ENGINE",
            "required_resources_list": [
                res
                for res, val in [
                    ("ICU Bed", requires_icu),
                    ("Ventilator", requires_ventilator),
                    ("Oxygen Support", requires_oxygen),
                    ("Emergency Physician", requires_emergency_physician),
                    (f"Specialist ({specialist_type})" if specialist_type else None, bool(specialist_type)),
                ]
                if val
            ],
        }


class LLMClinicalParser(RuleBasedClinicalParser):
    """
    Hybrid AI Clinical Parser: uses Gemini or OpenAI when GEMINI_API_KEY / OPENAI_API_KEY
    is configured in environment variables, falling back cleanly to RuleBasedClinicalParser.
    """

    async def parse_symptoms_async(self, symptoms_text: str, vitals: Dict[str, Any]) -> Dict[str, Any]:
        baseline = self.parse_symptoms(symptoms_text, vitals)
        gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
        openai_key = os.getenv("OPENAI_API_KEY", "").strip()

        if not gemini_key and not openai_key:
            return baseline

        prompt = (
            "Extract emergency referral triage fields as strict JSON with keys: "
            "emergency_type (string), priority (CRITICAL|HIGH|URGENT|STABLE), "
            "requires_icu (bool), requires_ventilator (bool), requires_oxygen (bool), "
            "specialist_type (string or null).\n"
            f"Symptoms: {symptoms_text}\nVitals: {json.dumps(vitals)}"
        )

        try:
            parsed_json = None
            async with httpx.AsyncClient(timeout=6.0) as client:
                if gemini_key:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={gemini_key}"
                    resp = await client.post(
                        url,
                        json={
                            "contents": [{"parts": [{"text": prompt}]}],
                            "generationConfig": {"responseMimeType": "application/json"},
                        },
                    )
                    if resp.status_code == 200:
                        text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                        parsed_json = json.loads(text)
                        mode = "GEMINI_LLM"
                elif openai_key:
                    resp = await client.post(
                        "https://api.openai.com/v1/chat/completions",
                        headers={"Authorization": f"Bearer {openai_key}"},
                        json={
                            "model": os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
                            "response_format": {"type": "json_object"},
                            "messages": [{"role": "user", "content": prompt}],
                        },
                    )
                    if resp.status_code == 200:
                        text = resp.json()["choices"][0]["message"]["content"]
                        parsed_json = json.loads(text)
                        mode = "OPENAI_LLM"

            if isinstance(parsed_json, dict):
                merged = {
                    **baseline,
                    "emergency_type": str(parsed_json.get("emergency_type") or baseline["emergency_type"]),
                    "priority": str(parsed_json.get("priority") or baseline["priority"]).upper(),
                    "requires_icu": bool(parsed_json.get("requires_icu", baseline["requires_icu"])),
                    "requires_ventilator": bool(parsed_json.get("requires_ventilator", baseline["requires_ventilator"])),
                    "requires_oxygen": bool(parsed_json.get("requires_oxygen", baseline["requires_oxygen"])),
                    "specialist_type": parsed_json.get("specialist_type") or baseline["specialist_type"],
                    "parser_mode": mode,
                }
                merged["required_resources_list"] = [
                    res
                    for res, val in [
                        ("ICU Bed", merged["requires_icu"]),
                        ("Ventilator", merged["requires_ventilator"]),
                        ("Oxygen Support", merged["requires_oxygen"]),
                        ("Emergency Physician", merged["requires_emergency_physician"]),
                        (f"Specialist ({merged['specialist_type']})" if merged["specialist_type"] else None, bool(merged["specialist_type"])),
                    ]
                    if val
                ]
                return merged
        except Exception:
            pass

        return baseline


clinical_parser = LLMClinicalParser()
