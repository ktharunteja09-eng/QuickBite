"""Zero-scan restaurant & dish search endpoint under `/api/v1/search`.

Zero Boto3 imports — delegates strictly to restaurant_service.
"""

from __future__ import annotations

from flask import Blueprint, jsonify, request

from app.routes._helpers import parse_limit
from app.services import restaurant_service

search_bp = Blueprint("search", __name__, url_prefix="/api/v1/search")


@search_bp.route("", methods=["GET"])
def search():
    q = request.args.get("q", "")
    limit = parse_limit(default=20, max_limit=50)
    result = restaurant_service.search_catalog(q, limit=limit)
    return jsonify(result), 200
