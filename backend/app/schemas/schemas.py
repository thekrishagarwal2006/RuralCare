from typing import Optional, List, Any
from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field
from app.models.models import UserRole, ReferralStatus, RerouteDecisionEnum

# Token schemas
class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: "UserOut"

class TokenData(BaseModel):
    username: Optional[str] = None
    role: Optional[UserRole] = None

# User schemas
class UserLogin(BaseModel):
    username: str
    password: str

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=8, max_length=128)

class UserOut(BaseModel):
    id: str
    username: str
    email: str
    full_name: str
    role: UserRole
    associated_entity_id: Optional[str] = None
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

# Hospital & Resource schemas
class ResourceUpdate(BaseModel):
    icu_occupied: Optional[int] = None
    general_beds_occupied: Optional[int] = None
    ventilators_occupied: Optional[int] = None
    oxygen_available: Optional[bool] = None
    blood_units_available: Optional[int] = None
    emergency_doctors_available: Optional[int] = None
    specialists_available: Optional[int] = None

class HospitalResourceOut(BaseModel):
    id: str
    hospital_id: str
    icu_total: int
    icu_occupied: int
    icu_reserved: int = 0
    icu_available: int
    general_beds_total: int
    general_beds_occupied: int
    general_beds_available: int
    ventilators_total: int
    ventilators_occupied: int
    ventilators_reserved: int = 0
    ventilators_available: int
    oxygen_available: bool
    blood_units_available: int
    emergency_doctors_available: int
    specialists_available: int
    last_updated: datetime
    model_config = ConfigDict(from_attributes=True)

class HospitalOut(BaseModel):
    id: str
    hospital_code: Optional[str] = None
    osm_id: Optional[str] = None
    name: str
    city: Optional[str] = None
    district: str
    state: str
    address: Optional[str] = None
    pincode: Optional[str] = None
    tier: str
    latitude: float
    longitude: float
    contact_number: str
    is_active: bool
    is_demo: bool = False
    resources: Optional[HospitalResourceOut] = None
    model_config = ConfigDict(from_attributes=True)

class PHCCenterOut(BaseModel):
    id: str
    name: str
    city: Optional[str] = None
    district: str
    state: str
    latitude: float
    longitude: float
    contact_number: str
    model_config = ConfigDict(from_attributes=True)

# Patient & Referral schemas
class PatientCreate(BaseModel):
    name: str
    age: int
    gender: str
    contact_number: Optional[str] = None
    medical_history: Optional[str] = None

class PatientOut(BaseModel):
    id: str
    name: str
    age: int
    gender: str
    contact_number: Optional[str] = None
    abha_id: Optional[str] = None
    medical_history: Optional[str] = None
    model_config = ConfigDict(from_attributes=True)

class ReferralCreate(BaseModel):
    patient_name: str
    age: int
    gender: str
    contact_number: Optional[str] = None
    abha_id: Optional[str] = None
    medical_history: Optional[str] = None
    phc_id: str
    emergency_type: str
    priority: str = "CRITICAL"
    symptoms: str
    spo2: Optional[int] = None
    heart_rate: Optional[int] = None
    blood_pressure: Optional[str] = None
    notes: Optional[str] = None
    # Optional clinician overrides after reviewing AI-extracted clinical requirements
    requires_icu: Optional[bool] = None
    requires_ventilator: Optional[bool] = None
    requires_oxygen: Optional[bool] = None
    requires_emergency_physician: Optional[bool] = None
    specialist_type: Optional[str] = None

class ClinicalParseRequest(BaseModel):
    symptoms: str
    spo2: Optional[int] = None
    heart_rate: Optional[int] = None
    blood_pressure: Optional[str] = None

class ReferralCompleteRequest(BaseModel):
    outcome_status: Optional[str] = "ADMITTED_STABILIZED"
    outcome_notes: Optional[str] = None
    feedback_rating: Optional[int] = Field(None, ge=1, le=5)

class ReferralAttachmentOut(BaseModel):
    id: str
    referral_id: str
    file_name: str
    content_type: str
    file_size: int
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

class ReferralRequirementOut(BaseModel):
    requires_icu: bool
    requires_ventilator: bool
    requires_oxygen: bool
    requires_emergency_physician: bool
    specialist_type: Optional[str] = None
    model_config = ConfigDict(from_attributes=True)

class ReferralOut(BaseModel):
    id: str
    referral_code: str
    patient_id: str
    phc_id: str
    origin_doctor_id: Optional[str] = None
    assigned_hospital_id: Optional[str] = None
    assigned_ambulance_id: Optional[str] = None
    status: ReferralStatus
    emergency_type: str
    priority: str
    symptoms: str
    spo2: Optional[int] = None
    heart_rate: Optional[int] = None
    blood_pressure: Optional[str] = None
    notes: Optional[str] = None
    outcome_status: Optional[str] = None
    outcome_notes: Optional[str] = None
    feedback_rating: Optional[int] = None
    handover_pin: Optional[str] = None
    handover_verified_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    patient: Optional[PatientOut] = None
    requirements: Optional[ReferralRequirementOut] = None
    hospital: Optional[HospitalOut] = None
    phc: Optional[PHCCenterOut] = None
    attachments: List[ReferralAttachmentOut] = []
    model_config = ConfigDict(from_attributes=True)

class HandoverVerifyRequest(BaseModel):
    pin: str = Field(..., min_length=4, max_length=6)

# Hospital Recommendation Candidate
class ScoreBreakdown(BaseModel):
    eta_score: float
    capacity_score: float
    tier_specialist_score: float
    load_stability_score: float

class HospitalCandidate(BaseModel):
    hospital: HospitalOut
    hospital_id: str
    hospital_name: str
    distance_km: float
    eta_minutes: int
    capability_match: bool
    missing_capabilities: List[str] = []
    icu_available: int
    ventilators_available: int
    oxygen_available: bool
    score: float
    recommendation_reason: str
    score_breakdown: Optional[ScoreBreakdown] = None
    surge_risk: str = "NORMAL"
    inbound_icu_count: int = 0
    projected_icu_after_inbound: Optional[int] = None
    model_config = ConfigDict(from_attributes=True)

# Ambulance & Location Schemas
class AmbulanceOut(BaseModel):
    id: str
    vehicle_number: str
    driver_name: str
    driver_phone: str
    ambulance_type: str = "ALS"
    has_ventilator: bool = True
    has_oxygen_cylinder: bool = True
    has_cardiac_monitor: bool = True
    has_defibrillator: bool = True
    home_hospital_id: Optional[str] = None
    current_latitude: float
    current_longitude: float
    last_speed: float = 0.0
    last_heading: float = 0.0
    last_accuracy: Optional[float] = None
    last_location_at: Optional[datetime] = None
    connection_status: str = "OFFLINE"
    is_available: bool
    completed_trips_count: int = 0
    active_trips_count: int = 0
    total_trips_count: int = 0
    model_config = ConfigDict(from_attributes=True)

class LocationUpdate(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    speed: Optional[float] = Field(0.0, ge=0.0, le=250.0)
    heading: Optional[float] = Field(0.0, ge=0.0, le=360.0)
    accuracy: Optional[float] = Field(None, ge=0.0, le=50000.0)
    timestamp: Optional[datetime] = None
    is_simulated: bool = False

class BatchLocationUpdate(BaseModel):
    locations: List[LocationUpdate]

# Rerouting Decision Schemas
class RerouteEvaluationRequest(BaseModel):
    referral_id: str
    current_latitude: Optional[float] = None
    current_longitude: Optional[float] = None

class RerouteActionRequest(BaseModel):
    reason: Optional[str] = None
    hospital_confirmed: Optional[bool] = None

class RerouteDecisionOut(BaseModel):
    id: Optional[str] = None
    referral_id: str
    referral_code: Optional[str] = None
    decision: RerouteDecisionEnum
    reason: str
    current_hospital_id: str
    current_hospital_name: str
    current_hospital_eta: int
    recommended_hospital_id: Optional[str] = None
    recommended_hospital_name: Optional[str] = None
    recommended_hospital_eta: Optional[int] = None
    status: str = "evaluated"
    approval_status: str = "PENDING_APPROVAL"
    hospital_confirmed: bool = False
    timestamp: Optional[datetime] = None
    model_config = ConfigDict(from_attributes=True)

# Audit Event
class ReferralEventOut(BaseModel):
    id: str
    referral_id: str
    event_type: str
    description: str
    actor_id: Optional[str] = None
    actor_name: Optional[str] = None
    actor_role: Optional[str] = None
    timestamp: datetime
    model_config = ConfigDict(from_attributes=True)
