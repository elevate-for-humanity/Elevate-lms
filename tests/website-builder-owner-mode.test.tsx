import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WebsiteBuilderOwnerMode } from '@/components/website-builder/WebsiteBuilderOwnerMode';

// Mock the necessary dependencies to isolate the component
vi.mock('@/components/website-builder/WebsiteDesignPicker', () => ({
  WebsiteDesignPicker: () => <div>Mock WebsiteDesignPicker</div>,
});

vi.mock('@/components/website-builder/WebsitePreview', () => ({
  WebsitePreview: () => <div>Mock WebsitePreview</div>,
});

vi.mock('@/components/website-builder/WebsitePublishPanel', () => {
  return {
    WebsitePublishPanel: () => <div>Mock WebsitePublishPanel</div>,
  };
});

describe('WebsiteBuilderOwnerMode', () => {
  it('renders the website builder interface for owners', async () => {
    render(<WebsiteBuilderOwnerMode />);

    // Check that key elements of the owner mode are present
    expect(screen.getByText(/Mock WebsiteDesignPicker/i)).toBeInTheDocument();
    expect(screen.getByText(/Mock WebsitePreview/i)).toBeInTheDocument();
    expect(screen.getByText(/Mock WebsitePublishPanel/i)).toBeInTheDocument();

    // Ensure the component does not crash and renders without errors
    expect(screen.queryByText(/error/i)).not.toBeInTheDocument();
  });
});