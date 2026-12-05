"""Aggregates all version-1 routers under ``/api/v1``."""

from fastapi import APIRouter

from app.api.v1 import account, admin, auth, behaviour, catalog, config, health, shopping, sql_practice

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(config.router)
api_router.include_router(account.users_router)
api_router.include_router(account.addresses_router)
api_router.include_router(account.notifications_router)
api_router.include_router(catalog.router)
api_router.include_router(catalog.reviews_router)
api_router.include_router(shopping.cart_router)
api_router.include_router(shopping.checkout_router)
api_router.include_router(shopping.orders_router)
api_router.include_router(shopping.payments_router)
api_router.include_router(sql_practice.router)
api_router.include_router(admin.router)
api_router.include_router(behaviour.router)
