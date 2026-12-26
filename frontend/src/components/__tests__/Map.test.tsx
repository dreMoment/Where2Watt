import { render, screen } from '@testing-library/react';
import React from 'react';
import type { Segment } from '@/types';
import { UiFeedbackProvider } from '../ui/UiFeedbackProvider';
import InteractiveMap from '../Map';

jest.mock('react-map-gl/maplibre', () => {
    const React = jest.requireActual<typeof import('react')>('react');

    const MockMap = React.forwardRef(function MockMap(
        { children, onLoad }: { children?: React.ReactNode; onLoad?: () => void },
        ref: React.ForwardedRef<unknown>,
    ) {
        const onLoadRef = React.useRef(onLoad);
        React.useImperativeHandle(ref, () => ({ fitBounds: jest.fn(), flyTo: jest.fn() }));
        React.useEffect(() => {
            onLoadRef.current?.();
        }, []);

        return <div data-testid="mock-map">{children}</div>;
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

describe('InteractiveMap', () => {
    const renderSelectedSegment = (elevationProfile: Segment['elevation_profile']) => {
        const segment: Segment = {
            id: "1",
            strava_url: "https://strava.com",
            name: "Test Climb",
            distance_km: 6.04,
            gradient_pct: 7.1,
            polyline: "abc",
            elevation_profile: elevationProfile,
            completion_times: { beginner: "10:00", intermediate: "08:00", advanced: "06:00" },
            approved: true
        };
        render(
            <UiFeedbackProvider>
                <InteractiveMap segments={[segment]} autoSelectFocusedSegment focusSegmentId="1" />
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
});
