import uuid
import enum
from datetime import datetime
from sqlalchemy import Column, String, Integer, Float, Boolean, DateTime, Enum, ForeignKey, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

def generate_uuid():
    return str(uuid.uuid4())

class UserRole(str, enum.Enum):
    PHC_DOCTOR = "PHC_DOCTOR"
    HOSPITAL_STAFF = "HOSPITAL_STAFF"
    AMBULANCE_OPERATOR = "AMBULANCE_OPERATOR"
    COMMAND_CENTER = "COMMAND_CENTER"
    ADMIN = "ADMIN"

class ReferralStatus(str, enum.Enum):
    PENDING = "PENDING"
    HOSPITAL_ACCEPTED = "HOSPITAL_ACCEPTED"
    ACCEPTED = "ACCEPTED"  # Legacy alias kept compatible with existing records
    AMBULANCE_ASSIGNED = "AMBULANCE_ASSIGNED"
    IN_TRANSIT = "IN_TRANSIT"
    AT_RISK = "AT_RISK"
    REROUTING = "REROUTING"
    ARRIVED = "ARRIVED"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    CONNECTION_LOST = "CONNECTION_LOST"


ACTIVE_REFERRAL_STATUSES = [
    ReferralStatus.PENDING,
    ReferralStatus.HOSPITAL_ACCEPTED,
    ReferralStatus.ACCEPTED,
    ReferralStatus.AMBULANCE_ASSIGNED,
    ReferralStatus.IN_TRANSIT,
    ReferralStatus.AT_RISK,
    ReferralStatus.REROUTING,
    ReferralStatus.ARRIVED,
    ReferralStatus.CONNECTION_LOST,
]

EN_ROUTE_REFERRAL_STATUSES = [
    ReferralStatus.HOSPITAL_ACCEPTED,
    ReferralStatus.ACCEPTED,
    ReferralStatus.AMBULANCE_ASSIGNED,
    ReferralStatus.IN_TRANSIT,
    ReferralStatus.AT_RISK,
    ReferralStatus.REROUTING,
    ReferralStatus.CONNECTION_LOST,
]

VALID_REFERRAL_TRANSITIONS = {
    ReferralStatus.PENDING: {
        ReferralStatus.HOSPITAL_ACCEPTED,
        ReferralStatus.ACCEPTED,
        ReferralStatus.AMBULANCE_ASSIGNED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.HOSPITAL_ACCEPTED: {
        ReferralStatus.AMBULANCE_ASSIGNED,
        ReferralStatus.IN_TRANSIT,
        ReferralStatus.AT_RISK,
        ReferralStatus.REROUTING,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.ACCEPTED: {
        ReferralStatus.AMBULANCE_ASSIGNED,
        ReferralStatus.IN_TRANSIT,
        ReferralStatus.AT_RISK,
        ReferralStatus.REROUTING,
        ReferralStatus.ARRIVED,
        ReferralStatus.COMPLETED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.AMBULANCE_ASSIGNED: {
        ReferralStatus.IN_TRANSIT,
        ReferralStatus.AT_RISK,
        ReferralStatus.REROUTING,
        ReferralStatus.CONNECTION_LOST,
        ReferralStatus.ARRIVED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.IN_TRANSIT: {
        ReferralStatus.AT_RISK,
        ReferralStatus.REROUTING,
        ReferralStatus.CONNECTION_LOST,
        ReferralStatus.ARRIVED,
        ReferralStatus.COMPLETED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.CONNECTION_LOST: {
        ReferralStatus.IN_TRANSIT,
        ReferralStatus.AT_RISK,
        ReferralStatus.REROUTING,
        ReferralStatus.ARRIVED,
        ReferralStatus.COMPLETED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.AT_RISK: {
        ReferralStatus.IN_TRANSIT,
        ReferralStatus.REROUTING,
        ReferralStatus.CONNECTION_LOST,
        ReferralStatus.ARRIVED,
        ReferralStatus.COMPLETED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.REROUTING: {
        ReferralStatus.IN_TRANSIT,
        ReferralStatus.AT_RISK,
        ReferralStatus.CONNECTION_LOST,
        ReferralStatus.ARRIVED,
        ReferralStatus.COMPLETED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.ARRIVED: {
        ReferralStatus.COMPLETED,
        ReferralStatus.CANCELLED,
    },
    ReferralStatus.COMPLETED: set(),
    ReferralStatus.CANCELLED: set(),
}


class RerouteApprovalStatus(str, enum.Enum):
    PENDING_APPROVAL = "PENDING_APPROVAL"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    AUTO_RESOLVED = "AUTO_RESOLVED"

class RerouteDecisionEnum(str, enum.Enum):
    CONTINUE = "CONTINUE"
    WAIT_AND_STABILIZE = "WAIT_AND_STABILIZE"
    REROUTE = "REROUTE"

class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    username = Column(String(100), unique=True, nullable=False, index=True)
    email = Column(String(255), unique=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(150), nullable=False)
    role = Column(Enum(UserRole), nullable=False)
    associated_entity_id = Column(String(36), nullable=True) # Linked PHC or Hospital ID
    created_at = Column(DateTime, default=datetime.utcnow)

class PHCCenter(Base):
    __tablename__ = "phc_centers"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    name = Column(String(255), nullable=False)
    city = Column(String(100), default="Pune", index=True)
    district = Column(String(100), nullable=False, index=True)
    state = Column(String(100), nullable=False, index=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    contact_number = Column(String(20), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

class Hospital(Base):
    __tablename__ = "hospitals"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    hospital_code = Column(String(50), unique=True, nullable=True, index=True)
    osm_id = Column(String(64), nullable=True)
    name = Column(String(255), nullable=False)
    city = Column(String(100), default="Pune", index=True)
    district = Column(String(100), nullable=False, index=True)
    state = Column(String(100), nullable=False, index=True)
    address = Column(Text, nullable=True)
    pincode = Column(String(20), nullable=True)
    tier = Column(String(50), default="Tertiary Care")
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    contact_number = Column(String(20), nullable=False)
    is_active = Column(Boolean, default=True)
    is_demo = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    resources = relationship("HospitalResource", back_populates="hospital", uselist=False)

class HospitalResource(Base):
    __tablename__ = "hospital_resources"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    hospital_id = Column(String(36), ForeignKey("hospitals.id"), unique=True, nullable=False)
    icu_total = Column(Integer, default=10)
    icu_occupied = Column(Integer, default=9)
    icu_reserved = Column(Integer, default=0)
    general_beds_total = Column(Integer, default=50)
    general_beds_occupied = Column(Integer, default=40)
    ventilators_total = Column(Integer, default=5)
    ventilators_occupied = Column(Integer, default=4)
    ventilators_reserved = Column(Integer, default=0)
    oxygen_available = Column(Boolean, default=True)
    blood_units_available = Column(Integer, default=15)
    emergency_doctors_available = Column(Integer, default=2)
    specialists_available = Column(Integer, default=3)
    last_updated = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    hospital = relationship("Hospital", back_populates="resources")

    @property
    def icu_available(self):
        return max(0, (self.icu_total or 0) - (self.icu_occupied or 0) - (self.icu_reserved or 0))

    @property
    def ventilators_available(self):
        return max(0, (self.ventilators_total or 0) - (self.ventilators_occupied or 0) - (self.ventilators_reserved or 0))

    @property
    def general_beds_available(self):
        return max(0, self.general_beds_total - self.general_beds_occupied)

class HospitalResourceEvent(Base):
    __tablename__ = "hospital_resource_events"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    hospital_id = Column(String(36), ForeignKey("hospitals.id"), nullable=False)
    resource_name = Column(String(100), nullable=False)
    previous_value = Column(Integer, nullable=False)
    new_value = Column(Integer, nullable=False)
    updated_by_user_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    timestamp = Column(DateTime, default=datetime.utcnow)

class Patient(Base):
    __tablename__ = "patients"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    name = Column(String(150), nullable=False)
    age = Column(Integer, nullable=False)
    gender = Column(String(20), nullable=False)
    contact_number = Column(String(20), nullable=True)
    abha_id = Column(String(30), nullable=True)
    medical_history = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

class Referral(Base):
    __tablename__ = "referrals"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    referral_code = Column(String(20), unique=True, nullable=False, index=True)
    patient_id = Column(String(36), ForeignKey("patients.id"), nullable=False)
    phc_id = Column(String(36), ForeignKey("phc_centers.id"), nullable=False)
    origin_doctor_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    assigned_hospital_id = Column(String(36), ForeignKey("hospitals.id"), nullable=True)
    assigned_ambulance_id = Column(String(36), ForeignKey("ambulances.id"), nullable=True)
    status = Column(Enum(ReferralStatus, native_enum=False, length=32), default=ReferralStatus.PENDING)
    emergency_type = Column(String(100), nullable=False)
    priority = Column(String(20), default="CRITICAL")
    symptoms = Column(Text, nullable=False)
    spo2 = Column(Integer, nullable=True)
    heart_rate = Column(Integer, nullable=True)
    blood_pressure = Column(String(20), nullable=True)
    notes = Column(Text, nullable=True)
    outcome_status = Column(String(40), nullable=True)
    outcome_notes = Column(Text, nullable=True)
    feedback_rating = Column(Integer, nullable=True)
    handover_pin = Column(String(6), nullable=True)
    handover_verified_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    requirements = relationship("ReferralRequirement", back_populates="referral", uselist=False)
    attachments = relationship("ReferralAttachment", back_populates="referral")
    patient = relationship("Patient")
    phc = relationship("PHCCenter")
    hospital = relationship("Hospital")
    ambulance = relationship("Ambulance")


class ReferralAttachment(Base):
    __tablename__ = "referral_attachments"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    referral_id = Column(String(36), ForeignKey("referrals.id"), nullable=False, index=True)
    file_name = Column(String(255), nullable=False)
    content_type = Column(String(100), nullable=False)
    file_size = Column(Integer, nullable=False)
    data_base64 = Column(Text, nullable=False)
    uploaded_by_user_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    referral = relationship("Referral", back_populates="attachments")

class ReferralRequirement(Base):
    __tablename__ = "referral_requirements"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    referral_id = Column(String(36), ForeignKey("referrals.id"), nullable=False, unique=True)
    requires_icu = Column(Boolean, default=False)
    requires_ventilator = Column(Boolean, default=False)
    requires_oxygen = Column(Boolean, default=False)
    requires_emergency_physician = Column(Boolean, default=False)
    specialist_type = Column(String(100), nullable=True)

    referral = relationship("Referral", back_populates="requirements")

class Ambulance(Base):
    __tablename__ = "ambulances"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    vehicle_number = Column(String(50), unique=True, nullable=False)
    driver_name = Column(String(150), nullable=False)
    driver_phone = Column(String(20), nullable=False)
    ambulance_type = Column(String(20), default="ALS") # ALS (Advanced Life Support) / BLS (Basic Life Support)
    has_ventilator = Column(Boolean, default=True)
    has_oxygen_cylinder = Column(Boolean, default=True)
    has_cardiac_monitor = Column(Boolean, default=True)
    has_defibrillator = Column(Boolean, default=True)
    home_hospital_id = Column(String(36), ForeignKey("hospitals.id"), nullable=True)
    current_latitude = Column(Float, nullable=False)
    current_longitude = Column(Float, nullable=False)
    last_speed = Column(Float, default=0.0)
    last_heading = Column(Float, default=0.0)
    last_accuracy = Column(Float, nullable=True)
    last_location_at = Column(DateTime, nullable=True)
    connection_status = Column(String(30), default="OFFLINE")
    is_available = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

class AmbulanceLocation(Base):
    __tablename__ = "ambulance_locations"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    ambulance_id = Column(String(36), ForeignKey("ambulances.id"), nullable=False)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    speed = Column(Float, default=0.0)
    heading = Column(Float, default=0.0)
    accuracy = Column(Float, nullable=True)
    is_simulated = Column(Boolean, default=False)
    timestamp = Column(DateTime, default=datetime.utcnow)

class ReroutingDecision(Base):
    __tablename__ = "rerouting_decisions"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    referral_id = Column(String(36), ForeignKey("referrals.id"), nullable=False)
    trigger_resource_event_id = Column(String(36), ForeignKey("hospital_resource_events.id"), nullable=True)
    current_hospital_id = Column(String(36), ForeignKey("hospitals.id"), nullable=False)
    recommended_hospital_id = Column(String(36), ForeignKey("hospitals.id"), nullable=True)
    decision = Column(Enum(RerouteDecisionEnum), nullable=False)
    reason = Column(Text, nullable=False)
    current_hospital_eta = Column(Integer, nullable=True)
    recommended_hospital_eta = Column(Integer, nullable=True)
    approval_status = Column(String(30), default="PENDING_APPROVAL")
    hospital_confirmed = Column(Boolean, default=False)
    approved_by_user_id = Column(String(36), nullable=True)
    confirmed_by_hospital_user_id = Column(String(36), nullable=True)
    rejection_reason = Column(Text, nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    timestamp = Column(DateTime, default=datetime.utcnow)

class ReferralEvent(Base):
    __tablename__ = "referral_events"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    referral_id = Column(String(36), ForeignKey("referrals.id"), nullable=False)
    event_type = Column(String(100), nullable=False)
    description = Column(Text, nullable=False)
    actor_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    timestamp = Column(DateTime, default=datetime.utcnow)
