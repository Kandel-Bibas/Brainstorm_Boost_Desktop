'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { COMMON_LANGUAGES, OTHER_LANGUAGES } from '@/constants/whisper-languages';
import { useRouter } from 'next/navigation';

export interface InstalledModel {
  name: string;
  file_name: string;
  size_bytes: number;
  path: string;
}

export interface ModelPickerResult {
  model: string;
  language: string;
  remember: boolean;
}

interface Props {
  open: boolean;
  onCancel: () => void;
  onConfirm: (result: ModelPickerResult) => void;
  initialModel?: string;
  initialLanguage?: string;
}

function formatBytes(n: number): string {
  const gb = n / 1024 / 1024 / 1024;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = n / 1024 / 1024;
  return `${mb.toFixed(0)} MB`;
}

export function SttModelPickerModal({
  open,
  onCancel,
  onConfirm,
  initialModel,
  initialLanguage,
}: Props) {
  const [models, setModels] = useState<InstalledModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedModel, setSelectedModel] = useState(initialModel ?? '');
  const [selectedLanguage, setSelectedLanguage] = useState(initialLanguage ?? 'auto');
  const [showOther, setShowOther] = useState(false);
  const [remember, setRemember] = useState(true);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    (async () => {
      setLoading(true);
      try {
        const list = await invoke<InstalledModel[]>('list_installed_whisper_models');
        setModels(list);
        if (!initialModel && list.length > 0) setSelectedModel(list[0].name);
      } finally {
        setLoading(false);
      }
    })();
  }, [open, initialModel]);

  const hasModels = models.length > 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Start recording</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Transcription model</Label>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading installed models…</div>
            ) : !hasModels ? (
              <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                <p>No Whisper models installed.</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onCancel();
                    router.push('/settings?tab=Transcriptionmodels');
                  }}
                >
                  Download a model
                </Button>
              </div>
            ) : (
              <Select value={selectedModel} onValueChange={setSelectedModel}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {models.map((m) => (
                    <SelectItem key={m.name} value={m.name}>
                      <div className="flex flex-col">
                        <span>{m.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatBytes(m.size_bytes)}
                        </span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="space-y-2">
            <Label>Language</Label>
            <Select
              value={selectedLanguage}
              onValueChange={(v) => {
                if (v === '__other__') {
                  setShowOther(true);
                  return;
                }
                setSelectedLanguage(v);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COMMON_LANGUAGES.map((l) => (
                  <SelectItem key={l.code} value={l.code}>
                    {l.label}
                  </SelectItem>
                ))}
                {!showOther && <SelectItem value="__other__">Other…</SelectItem>}
                {showOther &&
                  OTHER_LANGUAGES.map((l) => (
                    <SelectItem key={l.code} value={l.code}>
                      {l.label}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <Label htmlFor="remember-session" className="cursor-pointer">
              Remember for this session
            </Label>
            <Switch
              id="remember-session"
              checked={remember}
              onCheckedChange={setRemember}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              onConfirm({ model: selectedModel, language: selectedLanguage, remember })
            }
            disabled={!hasModels || !selectedModel}
          >
            Start recording
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
