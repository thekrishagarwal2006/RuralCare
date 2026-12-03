import time
from collections import defaultdict, deque
from typing import Dict
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db
from app.core.security import (
    verify_password,
    get_password_hash,
    is_legacy_password_hash,
    create_access_token,
    get_current_user,
)
from app.models.models import User
from app.schemas.schemas import UserLogin, Token, ChangePasswordRequest

router = APIRouter(prefix="/auth", tags=["Auth"])

# Sliding-window failed-login tracker for brute-force mitigation
_FAILED_ATTEMPTS: Dict[str, deque] = defaultdict(deque)


def _check_rate_limit(key: str):
    now = time.monotonic()
    window = settings.AUTH_RATE_LIMIT_WINDOW_SEC
    max_attempts = settings.AUTH_RATE_LIMIT_ATTEMPTS
    dq = _FAILED_ATTEMPTS[key]
    while dq and (now - dq[0]) > window:
        dq.popleft()
    if len(dq) >= max_attempts:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed login attempts. Try again in {window} seconds.",
        )


def _record_failure(key: str):
    _FAILED_ATTEMPTS[key].append(time.monotonic())


def _clear_failures(key: str):
    _FAILED_ATTEMPTS.pop(key, None)


@router.post("/login", response_model=Token)
def login(user_in: UserLogin, request: Request, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else "unknown"
    rate_key = f"{client_ip}:{user_in.username}"
    _check_rate_limit(rate_key)

    user = db.query(User).filter(User.username == user_in.username).first()
    if not user or not verify_password(user_in.password, user.hashed_password):
        _record_failure(rate_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    _clear_failures(rate_key)

    # Seamlessly upgrade legacy fixed-salt hashes to per-user salted bcrypt
    if is_legacy_password_hash(user.hashed_password):
        user.hashed_password = get_password_hash(user_in.password)
        db.commit()

    access_token = create_access_token(
        data={"sub": user.username, "role": user.role.value, "id": user.id}
    )
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": user,
    }


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must differ from current password",
        )

    current_user.hashed_password = get_password_hash(payload.new_password)
    db.commit()
    return {"status": "success", "message": "Password updated securely."}
