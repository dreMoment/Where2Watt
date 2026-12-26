import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

import services.elevation as elevation_service

# (47.27, 8.5) -> (47.275, 8.5) -> (47.275, 8.51), 1312.5 m long in Swiss coordinates.
SWISS_POLYLINE = "olo_H_d{r@g^??o}@"
SWISS_LINE_M = 1312.5
SHORT_SWISS_POLYLINE = "olo_H_d{r@cB?"  # 55.6 m
VANCOUVER_POLYLINE = "_upkHfebnV_pR_pR"


def _swisstopo_answer(distances, altitudes, status_code=200):
    points = [{"dist": d, "alts": {"COMB": a, "DTM2": a, "DTM25": a}} for d, a in zip(distances, altitudes)]
    return SimpleNamespace(status_code=status_code, json=lambda: points)


def _fetch(response, polyline=SWISS_POLYLINE, distance_m=1300.0):
    post = AsyncMock(side_effect=response) if isinstance(response, Exception) else AsyncMock(return_value=response)
    profile = asyncio.run(
        elevation_service.fetch_swisstopo_profile(SimpleNamespace(post=post), polyline, distance_m)
    )
    return profile, post


def _profile(altitudes):
    return [[i * 100.0, float(altitude)] for i, altitude in enumerate(altitudes)]


@pytest.mark.unit
def test_build_elevation_profile_resamples_to_about_100m():
    distances = [1000 + i * 7 for i in range(144)]  # 1001 m of stream, irregular 7 m spacing
    altitudes = [500 + i * 0.35 for i in range(144)]  # steady 5 %

    profile = elevation_service.build_elevation_profile(distances, altitudes)

    assert profile[0] == [0.0, 500.0]
    assert len(profile) == 11
    assert profile[-1][0] == pytest.approx(1001.0)
    assert profile[-1][1] == pytest.approx(500 + 143 * 0.35, abs=0.1)
    grades = [(b[1] - a[1]) / (b[0] - a[0]) for a, b in zip(profile, profile[1:])]
    assert all(g == pytest.approx(0.05, abs=0.002) for g in grades)


@pytest.mark.unit
def test_build_elevation_profile_averages_out_noise_but_keeps_both_ends():
    distances = [i * 25 for i in range(41)]
    altitudes = [500 + (4 if i % 2 else -4) for i in range(41)]
    altitudes[0], altitudes[-1] = 480, 530

    profile = elevation_service.build_elevation_profile(distances, altitudes)

    assert profile[0] == [0.0, 480.0]
    assert profile[-1] == [1000.0, 530.0]
    assert all(altitude == pytest.approx(500, abs=0.5) for _, altitude in profile[2:-2])


@pytest.mark.unit
def test_build_elevation_profile_rejects_unusable_streams():
    assert elevation_service.build_elevation_profile(None, [1, 2]) is None
    assert elevation_service.build_elevation_profile([0, 10], [1]) is None
    assert elevation_service.build_elevation_profile([0], [1]) is None
    assert elevation_service.build_elevation_profile([5, 5], [1, 2]) is None


@pytest.mark.unit
def test_decode_polyline_returns_lat_lng_pairs():
    assert elevation_service.decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@") == [
        (38.5, -120.2),
        (40.7, -120.95),
        (43.252, -126.453),
    ]


@pytest.mark.unit
def test_to_lv95_matches_the_example_published_by_swisstopo():
    lat, lng = 46 + 2 / 60 + 38.87 / 3600, 8 + 43 / 60 + 49.79 / 3600

    assert elevation_service._to_lv95(lat, lng) == pytest.approx((2_699_999.76, 1_099_999.97), abs=0.1)


@pytest.mark.unit
@pytest.mark.parametrize("status_code", [200, 203])
def test_fetch_swisstopo_profile_scales_heights_to_the_strava_distance(status_code):
    distances = [i * SWISS_LINE_M / 50 for i in range(51)]
    altitudes = [500 + i for i in range(51)]

    profile, post = _fetch(_swisstopo_answer(distances, altitudes, status_code))

    assert profile[0] == [0.0, 500.0]
    assert profile[-1] == [1300.0, 550.0]
    assert len(profile) == 14
    data = post.await_args.kwargs["data"]
    assert post.await_args.args == ("https://api3.geo.admin.ch/rest/services/profile.json",)
    assert (data["sr"], data["nb_points"]) == ("2056", "53")
    line = json.loads(data["geom"])
    assert line["type"] == "LineString"
    assert line["coordinates"][0] == pytest.approx([2_680_315.8, 1_235_998.1])
    assert len(line["coordinates"]) == 3


@pytest.mark.unit
@pytest.mark.parametrize("polyline", [None, "", "xyz", VANCOUVER_POLYLINE])
def test_fetch_swisstopo_profile_skips_lines_it_cannot_cover(polyline):
    profile, post = _fetch(_swisstopo_answer([0, 100], [500, 510]), polyline=polyline)

    assert profile is None
    post.assert_not_awaited()


@pytest.mark.unit
@pytest.mark.parametrize(
    "distances",
    [
        pytest.param([], id="no-heights"),
        pytest.param([i * 25 for i in range(20)], id="end-missing"),
        pytest.param([400 + i * 25 for i in range(37)], id="start-missing"),
        pytest.param([i * 25 for i in range(53) if not 20 < i < 30], id="gap-in-the-middle"),
    ],
)
def test_fetch_swisstopo_profile_needs_heights_for_the_whole_segment(distances):
    profile, _ = _fetch(_swisstopo_answer(distances, [500] * len(distances), 203))

    assert profile is None


@pytest.mark.unit
@pytest.mark.parametrize("distances", [[], [0]])
def test_fetch_swisstopo_profile_handles_short_segments_without_heights(distances):
    answer = _swisstopo_answer(distances, [500] * len(distances), 203)

    profile, post = _fetch(answer, polyline=SHORT_SWISS_POLYLINE, distance_m=55.0)

    assert profile is None
    post.assert_awaited_once()


def _not_json():
    raise ValueError("not JSON")


@pytest.mark.unit
@pytest.mark.parametrize(
    "response",
    [
        pytest.param(httpx.ConnectTimeout("timed out"), id="timeout"),
        pytest.param(SimpleNamespace(status_code=500), id="server-error"),
        pytest.param(SimpleNamespace(status_code=200, json=_not_json), id="not-json"),
        pytest.param(SimpleNamespace(status_code=200, json=lambda: {"error": "x"}), id="unexpected-shape"),
        pytest.param(SimpleNamespace(status_code=200, json=lambda: [{"dist": 0, "alts": {"COMB": None}}]), id="no-height"),
    ],
)
def test_fetch_swisstopo_profile_returns_none_when_the_service_fails(response):
    profile, post = _fetch(response)

    assert profile is None
    post.assert_awaited_once()


@pytest.mark.unit
def test_choose_elevation_profile_prefers_swisstopo_over_a_noisy_strava_profile():
    swisstopo = _profile([500, 506, 512, 518, 524, 530])
    strava = _profile([490, 500, 497, 512, 508, 525])

    assert elevation_service.choose_elevation_profile(swisstopo, strava) is swisstopo


@pytest.mark.unit
@pytest.mark.parametrize("offset", [pytest.param(-40, id="bridge"), pytest.param(40, id="tunnel")])
def test_choose_elevation_profile_keeps_strava_on_large_bridges_and_in_tunnels(offset):
    strava = _profile([500, 506, 512, 518, 524, 530])
    swisstopo = _profile([500, 506, 512 + offset, 518 + offset, 524, 530])

    assert elevation_service.choose_elevation_profile(swisstopo, strava) is strava


@pytest.mark.unit
def test_choose_elevation_profile_uses_whichever_profile_exists():
    profile = _profile([500, 505])

    assert elevation_service.choose_elevation_profile(profile, None) is profile
    assert elevation_service.choose_elevation_profile(None, profile) is profile
    assert elevation_service.choose_elevation_profile(None, None) is None
