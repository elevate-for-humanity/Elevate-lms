import { GoogleLessonAuthor } from 'lib/ultimate-course-builder/instructional/google-lesson-author'; import { render, screen } from '@testing-library/react'; import '@testing-library/jest-dom/extend-expect';

// Test case for the corrected behavior
it('should not throw an error when objectiveIds are provided', () => {
    const mockObjectiveIds = ['objective1', 'objective2'];
    const component = render(<GoogleLessonAuthor objectiveIds={mockObjectiveIds} />);
    expect(component).toBeInTheDocument();
});

// Test case for the corrected behavior
it('should throw an error when no objectiveIds are provided', () => {
    const component = render(<GoogleLessonAuthor />);
    expect(() => screen.getByText('INTERACTION_OBJECTIVE_MAPPING_MISSING')).toThrow();
});