'use client';

import { useActionState } from 'react';
import { acknowledgeLearnerOrientation } from '@/apps/lms/app/lms/(app)/orientation/actions';

export default function OrientationAcknowledgement() {
  const [state, action, pending] = useActionState(acknowledgeLearnerOrientation, { error: '' });
  return (
