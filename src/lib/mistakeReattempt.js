export function resolveMistakeQuestionIds(stateIds, storedIds) {
  let candidates = stateIds;
  if (!Array.isArray(candidates) && storedIds) {
    try {
      candidates = JSON.parse(storedIds);
    } catch {
      throw new Error('The saved missed-question list is corrupted. Return to the test result and try again.');
    }
  }

  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error('No missed questions were provided. Return to the test result and try again.');
  }

  const ids = candidates.map((id) => String(id ?? '').trim());
  if (ids.some((id) => !id)) {
    throw new Error('The missed-question list is invalid. Return to the test result and try again.');
  }

  return [...new Set(ids)];
}

export function resolveConfiguredMistakeQuestionIds(state, sourceAttemptId) {
  if (
    state?.mistake_timer_source_attempt_id !== sourceAttemptId
    || state?.mistake_timer_configured !== true
  ) {
    throw new Error('The saved mistake reattempt could not be verified. Return to the test result and try again.');
  }

  return resolveMistakeQuestionIds(state.mistake_timer_question_ids, null);
}

export function filterMistakeQuestions(questions, mistakeIds) {
  const idSet = new Set(mistakeIds);
  if (idSet.size === 0) {
    throw new Error('A mistake reattempt needs at least one valid question.');
  }

  const selectedQuestions = [];
  const matchedIds = new Set();
  questions.forEach((question) => {
    const questionId = String(question.id || question.question_id || '');
    if (idSet.has(questionId) && !matchedIds.has(questionId)) {
      matchedIds.add(questionId);
      selectedQuestions.push(question);
    }
  });

  if (matchedIds.size !== idSet.size) {
    throw new Error('Some missed questions are no longer available. The full test was not started.');
  }

  return selectedQuestions;
}

export function getMistakeReattemptDurationSeconds(questionCount) {
  const count = Number(questionCount);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('A mistake reattempt needs at least one valid question.');
  }
  return count * 60;
}
