import { describe, it, expect } from 'vitest';
import { HVAC_TECHNICIAN } from '@/data/programs/hvac-technician';

describe('HVAC Technician Program Enrollment Package', () => {
  it('should include EPA 608 course, practice exams, and proctored exam in self-pay package', () => {
    const program = HVAC_TECHNICIAN;
    
    // Verify the program has a self-pay cost
    expect(program.selfPayCost).toBe(5000);
    
    // Verify the program includes the EPA 608 package details
    expect(program.description).toContain('EPA 608 Universal testing');
    expect(program.description).toContain('four practice exams');
    expect(program.description).toContain('ESCO EPA 608 exam proctored by Elevate');
    
    // Verify the program title reflects the correct package
    expect(program.title).toBe('HVAC Certification');
  });
});