import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { setViewport } from '@/testUtils/viewport';
import type { Segment } from '@/types';
import AdminSegmentPreviewModal from '../AdminSegmentPreviewModal';
import { UiFeedbackProvider } from '../ui/UiFeedbackProvider';
import InteractiveMap from '../Map';

const mockMapSize = { clientWidth: 1280, clientHeight: 800 };
const mockMap = {
    fitBounds: jest.fn(),
    getContainer: () => mockMapSize,
    resize: jest.fn(),
    setCenterElevation: jest.fn(),
};

jest.mock('react-map-gl/maplibre', () => {
    const React = jest.requireActual<typeof import('react')>('react');

    const MockMap = React.forwardRef(function MockMap(
        { children, onLoad, onClick }: {
            children?: React.ReactNode;
            onLoad?: () => void;
            onClick?: (event: { features: { properties: { id: string } }[] }) => void;
        },
        ref: React.ForwardedRef<unknown>,
    ) {
        const onLoadRef = React.useRef(onLoad);
        React.useImperativeHandle(ref, () => mockMap);
        React.useEffect(() => {
            onLoadRef.current?.();
        }, []);

        const tapSegment = () => onClick?.({ features: [{ properties: { id: '1' } }] });
        return <div data-testid="mock-map" onClick={tapSegment}>{children}</div>;
    });

    return {
        __esModule: true,
        default: MockMap,
        Popup: ({ children }: { children?: React.ReactNode }) => <div data-testid="mock-popup">{children}</div>,
        Source: ({ children }: { children?: React.ReactNode }) => <div data-testid="mock-source">{children}</div>,
        Layer: () => <div data-testid="mock-layer" />,
        NavigationControl: () => null,
    };
});

jest.mock('@/utils/polyline', () => ({
    decodePolyline: () => [[0, 0], [1, 1]],
}));

const segment: Segment = {
    id: "1",
    strava_url: "https://strava.com",
    name: "Test Climb",
    distance_km: 6.04,
    gradient_pct: 7.1,
    polyline: "abc",
    elevation_profile: [[0, 475], [100, 470], [3000, 700], [6040, 922]],
    completion_times: { beginner: "10:00", intermediate: "08:00", advanced: "06:00" },
    approved: true
};

function setScreen(width: number, height: number, mapWidth: number, mapHeight: number) {
    Object.assign(mockMapSize, { clientWidth: mapWidth, clientHeight: mapHeight });
    setViewport(width, height);
}

/** The part of the map in which the last map movement placed the route. */
function getRouteArea() {
    const { padding } = mockMap.fitBounds.mock.lastCall![1];
    const { top, bottom, left, right } =
        typeof padding === 'number' ? { top: padding, bottom: padding, left: padding, right: padding } : padding;
    return {
        top,
        left,
        bottom: mockMapSize.clientHeight - bottom,
        width: mockMapSize.clientWidth - left - right,
        height: mockMapSize.clientHeight - top - bottom,
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    setScreen(1280, 800, 1280, 800);
});

describe('InteractiveMap', () => {
    const renderSelectedSegment = (elevationProfile: Segment['elevation_profile']) => {
        render(
            <UiFeedbackProvider>
                <InteractiveMap
                    segments={[{ ...segment, elevation_profile: elevationProfile }]}
                    autoSelectFocusedSegment
                    focusSegmentId="1"
                />
            </UiFeedbackProvider>
        );
    };

    it('draws the stored heights of the selected segment unchanged, small dips included', () => {
        renderSelectedSegment([[0, 475], [100, 470], [3000, 700], [6040, 922]]);

        expect(screen.getByRole('img', { name: 'Elevation profile: 6.0 km, from 470 m to 922 m' })).toBeInTheDocument();
        expect(screen.getByText('↗ 447 m')).toBeInTheDocument();
    });

    it('says so when a segment has no stored heights', () => {
        renderSelectedSegment(null);

        expect(screen.getByText(/Not available for this segment/)).toBeInTheDocument();
    });

    it.each([
        { device: 'a phone', width: 390, height: 844 },
        { device: 'a phone held sideways', width: 844, height: 390 },
    ])('moves to an existing segment after it was submitted again on $device', ({ width, height }) => {
        setScreen(width, height, width, height);
        const { rerender } = render(<InteractiveMap segments={[segment]} />);
        jest.clearAllMocks(); // a first visit starts with all segments in view

        rerender(<InteractiveMap segments={[segment]} focusSegmentId="1" focusSegmentNonce={1} />);

        expect(getRouteArea().width).toBeGreaterThan(200);
        expect(getRouteArea().height).toBeGreaterThan(150);
    });

    it.each([
        { device: 'a computer', width: 1280, height: 800 },
        { device: 'a small phone', width: 360, height: 640 },
        { device: 'a phone held sideways', width: 750, height: 340 },
    ])('shows a tapped route below the filter summary on $device', ({ width, height }) => {
        setScreen(width, height, width, height);
        render(
            <UiFeedbackProvider>
                <InteractiveMap segments={[segment]} isFiltered />
            </UiFeedbackProvider>
        );

        fireEvent.click(screen.getByTestId('mock-map'));

        // The summary ends 118 px from the top.
        expect(getRouteArea().top).toBeGreaterThan(118);
    });

    it.each([
        { device: 'a phone', upright: [390, 844], sideways: [844, 390], detailsWidth: 360 },
        { device: 'a small phone', upright: [375, 667], sideways: [667, 375], detailsWidth: 360 },
        { device: 'a tablet', upright: [820, 1180], sideways: [1180, 820], detailsWidth: 392 },
    ])('frames the open route beside the details when $device is turned', ({ upright, sideways, detailsWidth }) => {
        const holdPhone = ([width, height]: number[]) => setScreen(width, height, width, height);
        holdPhone(upright);
        renderSelectedSegment(segment.elevation_profile);
        jest.clearAllMocks();

        holdPhone(sideways);

        expect(mockMap.fitBounds).toHaveBeenCalledTimes(1);
        expect(mockMap.resize.mock.invocationCallOrder[0]).toBeLessThan(mockMap.fitBounds.mock.invocationCallOrder[0]);
        expect(getRouteArea().left + getRouteArea().width).toBeLessThanOrEqual(sideways[0] - detailsWidth);
        expect(getRouteArea().width).toBeGreaterThan(200);
        expect(getRouteArea().height).toBeGreaterThan(200);
    });
});

describe('segment preview window', () => {
    const renderPreview = () => {
        render(
            <UiFeedbackProvider>
                <AdminSegmentPreviewModal segment={segment} onClose={() => {}} />
            </UiFeedbackProvider>
        );
    };
    const chartName = 'Elevation profile: 6.0 km, from 470 m to 922 m';

    it('shows the route above the segment details on a phone', () => {
        setScreen(390, 844, 356, 692);
        renderPreview();

        const details = screen.getByRole('region', { name: 'Segment details: Test Climb' });
        expect(within(details).getByRole('img', { name: chartName })).toBeInTheDocument();
        expect(screen.getAllByRole('img', { name: chartName })).toHaveLength(1);
        // The details cover up to 62 % of the map from below.
        expect(getRouteArea().bottom).toBeLessThan(692 * 0.38);
        expect(getRouteArea().height).toBeGreaterThan(150);
        expect(getRouteArea().width).toBeGreaterThan(250);
    });

    it('moves the route above the segment details when it is tapped after closing them on a phone', () => {
        setScreen(390, 844, 356, 692);
        renderPreview();
        fireEvent.click(screen.getByRole('button', { name: 'Close segment details' }));
        jest.clearAllMocks();

        fireEvent.click(screen.getByTestId('mock-map'));

        expect(screen.getByRole('region', { name: 'Segment details: Test Climb' })).toBeInTheDocument();
        expect(getRouteArea().bottom).toBeLessThan(692 * 0.38);
    });

    it('shows the route beside the segment details after the phone is turned', () => {
        setScreen(390, 844, 356, 692);
        renderPreview();
        jest.clearAllMocks();

        setScreen(844, 390, 812, 320);

        expect(mockMap.fitBounds).toHaveBeenCalledTimes(1);
        expect(mockMap.resize.mock.invocationCallOrder[0]).toBeLessThan(mockMap.fitBounds.mock.invocationCallOrder[0]);
        expect(screen.getAllByRole('img', { name: chartName })).toHaveLength(1);
        // The details are 350 px wide and start 16 px from the left.
        expect(getRouteArea().left).toBeGreaterThan(366);
        expect(getRouteArea().width).toBeGreaterThan(250);
        expect(getRouteArea().height).toBeGreaterThan(200);
    });

    it('tells the map how high the route lies before moving there', () => {
        renderPreview();

        // Halfway between 470 m and 922 m; the map draws all heights doubled.
        expect(mockMap.setCenterElevation).toHaveBeenCalledWith(696 * 2);
        expect(mockMap.setCenterElevation.mock.invocationCallOrder[0]).toBeLessThan(
            mockMap.fitBounds.mock.invocationCallOrder[0]
        );
    });

    it('shows the route beside the segment details and above the chart on a computer', () => {
        setScreen(1280, 860, 1246, 705);
        renderPreview();

        // The details end 366 px from the left, the chart starts 299 px from the bottom.
        expect(getRouteArea().left).toBeGreaterThan(366);
        expect(getRouteArea().bottom).toBeLessThan(705 - 299);
        expect(getRouteArea().width).toBeGreaterThan(700);
        expect(getRouteArea().height).toBeGreaterThan(300);
    });
});
