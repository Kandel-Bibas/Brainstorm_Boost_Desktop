import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import Analytics from '@/lib/analytics';

interface TemplateMeta {
  id: string;
  name: string;
  description: string;
}

export function useTemplates() {
  const [availableTemplates, setAvailableTemplates] = useState<TemplateMeta[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('standard_meeting');

  useEffect(() => {
    invoke<TemplateMeta[]>('api_list_templates')
      .then(setAvailableTemplates)
      .catch((err) => console.error('Failed to list templates:', err));
  }, []);

  const handleTemplateSelection = useCallback((templateId: string, templateName: string) => {
    setSelectedTemplate(templateId);
    toast.success('Template selected', {
      description: `Using "${templateName}" for summary generation.`,
    });
    Analytics.trackFeatureUsed('template_selected');
  }, []);

  return { availableTemplates, selectedTemplate, handleTemplateSelection };
}
