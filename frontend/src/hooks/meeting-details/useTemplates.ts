import { useCallback } from 'react';

// NOTE: Summary template picker removed (per fork trimming).
// We hard-code a single general template. The hook keeps the same shape so
// callers continue to compile, but the picker UI has been removed.

const DEFAULT_TEMPLATE_ID = 'standard_meeting';
const DEFAULT_TEMPLATE_NAME = 'Standard Meeting';
const DEFAULT_TEMPLATE_DESCRIPTION = 'General-purpose meeting summary template.';

export function useTemplates() {
  // Expose a single-element list so any residual UI that filters on it renders
  // nothing (we filter on length > 1 now) — but keep it available for logging.
  const availableTemplates: Array<{ id: string; name: string; description: string }> = [
    {
      id: DEFAULT_TEMPLATE_ID,
      name: DEFAULT_TEMPLATE_NAME,
      description: DEFAULT_TEMPLATE_DESCRIPTION,
    },
  ];

  const selectedTemplate = DEFAULT_TEMPLATE_ID;

  const handleTemplateSelection = useCallback((_templateId: string, _templateName: string) => {
    // no-op: template picker removed
  }, []);

  return {
    availableTemplates,
    selectedTemplate,
    handleTemplateSelection,
  };
}
