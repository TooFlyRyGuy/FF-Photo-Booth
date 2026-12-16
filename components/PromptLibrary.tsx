import React, { useState, useEffect, useRef } from 'react';
import LoadingButton from './LoadingButton';
import { supabase } from '../lib/supabase';
import { Plus, CreditCard as Edit2, Trash2, Tag, X, Save, Image as ImageIcon, Search, Upload, Check, Globe, Lock, Sparkles, TriangleAlert as AlertTriangle, ChevronDown, ChevronUp, Languages, EyeOff } from 'lucide-react';
import { generateBoothImage } from '../services/geminiService';
import { compressBase64Image } from '../services/imageCompression';
import { checkCreditAvailability, consumeCredit, maybeSendLowCreditWarning } from '../services/creditService';
import { getGlobalSettings, getPromptTranslations, savePromptTranslationsBatch, autoTranslatePrompts } from '../services/backendService';
import { SUPPORTED_LANGUAGES, LanguageCode } from '../lib/i18n';
import { PromptTranslation, PromptCustomField } from '../types';
import PromptEditor from './PromptEditor';
import CardLayoutEditor from './CardLayoutEditor';
import { DEFAULT_CARD_PROMPT_TEXT, defaultCardFields, isCardLayoutField, withoutCardLayout } from '../lib/cardLayout';
import ReferenceRoleFields from './ReferenceRoleFields';

const DEMO_TENANT_ID = '00000000-0000-0000-0000-000000000001';

interface Prompt {
  id: string;
  name: string;
  description: string;
  category: string;
  promptText: string;
  previewImage: string;
  referenceImage: string | null;
  referenceImages?: { url: string; strength?: number; role?: string | null; roleLabel?: string | null; roleNote?: string | null }[];
  referenceStrength?: number;
  tags: string[];
  isActive: boolean;
  usageCount: number;
  userId?: string | null;
  isPublic?: boolean;
  customFields?: PromptCustomField[];
  mode?: 'photo' | 'sticker' | 'video' | 'card';
  subcategory?: string;
}

interface PromptLibraryProps {
  userId: string;
  onClose: () => void;
  eventId?: string | null;
  selectedPrompts?: Prompt[];
  onPromptsSelected?: (prompts: Prompt[]) => void;
  onAddToEvent?: (prompt: Prompt) => void;
}

const PromptLibrary: React.FC<PromptLibraryProps> = ({ userId, onClose, eventId, selectedPrompts = [], onPromptsSelected, onAddToEvent }) => {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [filteredPrompts, setFilteredPrompts] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [allCategories, setAllCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [isCategoryFilterOpen, setIsCategoryFilterOpen] = useState(false);
  const categoryFilterRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isCategoryFilterOpen) return;
    const handler = (e: MouseEvent) => {
      if (categoryFilterRef.current && !categoryFilterRef.current.contains(e.target as Node)) {
        setIsCategoryFilterOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [isCategoryFilterOpen]);

  const [searchQuery, setSearchQuery] = useState('');
  const [editingPrompt, setEditingPrompt] = useState<Prompt | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [eventModePrompts, setEventModePrompts] = useState<Prompt[]>(selectedPrompts);
  const [isPublic, setIsPublic] = useState(false);
  const [categoryIsNew, setCategoryIsNew] = useState(false);
  const [testingPrompt, setTestingPrompt] = useState<Prompt | null>(null);
  const [testSourceImage, setTestSourceImage] = useState<string>('');
  const [testReferenceImage, setTestReferenceImage] = useState<string>('');
  const [testGeneratedImage, setTestGeneratedImage] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string>('');
  const [totalCount, setTotalCount] = useState(0);
  const hasLoadedRef = useRef(false);
  const [userCredits, setUserCredits] = useState<number>(0);
  const [isTagFilterOpen, setIsTagFilterOpen] = useState(false);
  const [promptTranslations, setPromptTranslations] = useState<Record<string, { name: string; description: string }>>({});
  const [showTranslations, setShowTranslations] = useState(false);
  const [isTranslatingPrompt, setIsTranslatingPrompt] = useState(false);
  const [isSavingTranslations, setIsSavingTranslations] = useState(false);
  const [privateCategories, setPrivateCategories] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      loadPrompts();
      checkUserCredits();
    }
  }, [userId]);

  const checkUserCredits = async () => {
    try {
      const creditCheck = await checkCreditAvailability(userId, 'image');
      setUserCredits(creditCheck.available ? creditCheck.remaining : 0);
    } catch (error) {
      console.error('Error checking credits:', error);
      setUserCredits(0);
    }
  };

  useEffect(() => {
    if (searchQuery.trim()) {
      searchPrompts(searchQuery);
    } else {
      filterPrompts();
    }
  }, [prompts, selectedTags, selectedCategory, searchQuery]);

  const loadPrompts = async () => {
    setLoading(true);
    setPrompts([]);

    try {
      const { data, error } = await supabase
        .from('prompts')
        .select('id, name, description, category, tags, preview_image_url, reference_image_url, reference_images, reference_strength, usage_count, user_id, is_active, is_public, custom_fields, mode, subcategory')
        .eq('is_active', true)
        .order('category')
        .order('name');

      if (error) throw error;

      const allPrompts = data.map((prompt: any) => ({
        id: prompt.id,
        name: prompt.name,
        description: prompt.description,
        category: prompt.category,
        promptText: '',
        previewImage: prompt.preview_image_url || '',
        referenceImage: prompt.reference_image_url || '',
        referenceImages: (prompt as any).reference_images || undefined,
        referenceStrength: (prompt as any).reference_strength ?? 30,
        tags: prompt.tags || [],
        isActive: prompt.is_active,
        usageCount: prompt.usage_count || 0,
        userId: prompt.user_id,
        isPublic: prompt.is_public,
        customFields: (prompt as any).custom_fields || undefined,
        mode: (prompt as any).mode || 'photo',
        subcategory: (prompt as any).subcategory || '',
      }));

      setPrompts(allPrompts);
      setTotalCount(allPrompts.length);
      extractAllTags(allPrompts);

      const catSet = new Set<string>();
      allPrompts.forEach(p => { if (p.category) catSet.add(p.category); });
      setAllCategories(Array.from(catSet).sort());

      const { data: catPrivacy } = await supabase
        .from('prompt_categories')
        .select('category, is_private')
        .eq('is_private', true);
      setPrivateCategories(new Set((catPrivacy || []).map(c => c.category)));
    } catch (error) {
      console.error('Error loading prompts:', error);
    } finally {
      setLoading(false);
    }
  };

  const toggleCategoryPrivacy = async (category: string) => {
    const isCurrentlyPrivate = privateCategories.has(category);
    setPrivateCategories(prev => {
      const next = new Set(prev);
      if (isCurrentlyPrivate) next.delete(category);
      else next.add(category);
      return next;
    });
    try {
      if (isCurrentlyPrivate) {
        const { data: existing } = await supabase
          .from('prompt_categories')
          .select('id')
          .eq('category', category)
          .maybeSingle();
        if (existing) {
          await supabase
            .from('prompt_categories')
            .update({ is_private: false })
            .eq('id', existing.id);
        }
      } else {
        await supabase
          .from('prompt_categories')
          .upsert({ category, is_private: true }, { onConflict: 'category' });
      }
    } catch (err) {
      console.error('Failed to update category privacy:', err);
      setPrivateCategories(prev => {
        const next = new Set(prev);
        if (isCurrentlyPrivate) next.add(category);
        else next.delete(category);
        return next;
      });
    }
  };

  const extractAllTags = (promptList: Prompt[]) => {
    const tagSet = new Set<string>();
    promptList.forEach(prompt => {
      prompt.tags.forEach(tag => tagSet.add(tag));
    });
    setAllTags(Array.from(tagSet).sort());
  };

  const searchPrompts = (query: string) => {
    const searchTerm = query.toLowerCase().trim();
    let results = prompts.filter(p =>
      p.name.toLowerCase().includes(searchTerm) ||
      (p.description || '').toLowerCase().includes(searchTerm) ||
      p.category.toLowerCase().includes(searchTerm) ||
      (p.tags || []).some(t => t.toLowerCase().includes(searchTerm))
    );

    if (selectedCategory) {
      results = results.filter(p => p.category === selectedCategory);
    }

    if (selectedTags.length > 0) {
      results = results.filter(p => selectedTags.some(tag => (p.tags || []).includes(tag)));
    }

    setFilteredPrompts(results);
  };

  const filterPrompts = () => {
    let filtered = prompts;

    if (selectedCategory) {
      filtered = filtered.filter(prompt => prompt.category === selectedCategory);
    }

    if (selectedTags.length > 0) {
      filtered = filtered.filter(prompt =>
        selectedTags.some(tag => prompt.tags.includes(tag))
      );
    }

    setFilteredPrompts(filtered);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags(prev =>
      prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
    );
  };

  const handleCreateNew = () => {
    setEditingPrompt({
      id: '',
      name: '',
      description: '',
      category: 'Custom',
      promptText: '',
      previewImage: '',
      referenceImage: null,
      referenceImages: [],
      referenceStrength: 30,
      tags: [],
      isActive: true,
      usageCount: 0,
      mode: 'photo',
      subcategory: '',
    });
    setIsCreating(true);
    setIsPublic(false);
    setCategoryIsNew(false);
  };

  const handleEdit = async (prompt: Prompt) => {
    const mergeLegacyRef = (p: Prompt): Prompt => {
      const hasRefs = p.referenceImages && p.referenceImages.length > 0;
      if (!hasRefs && p.referenceImage) {
        return { ...p, referenceImages: [{ url: p.referenceImage, strength: p.referenceStrength ?? 30 }] };
      }
      return p;
    };

    if (!prompt.promptText) {
      const { data, error } = await supabase
        .from('prompts')
        .select('prompt_text, custom_fields, mode, subcategory')
        .eq('id', prompt.id)
        .maybeSingle();

      if (data && !error) {
        const fullPrompt = mergeLegacyRef({ ...prompt, promptText: data.prompt_text || '', customFields: (data as any).custom_fields || prompt.customFields || undefined, mode: (data as any).mode || prompt.mode || 'photo', subcategory: (data as any).subcategory || prompt.subcategory || '' });
        setEditingPrompt(fullPrompt);
        setPrompts(prev => prev.map(p => p.id === prompt.id ? fullPrompt : p));
      } else {
        setEditingPrompt(mergeLegacyRef({ ...prompt }));
      }
    } else {
      setEditingPrompt(mergeLegacyRef({ ...prompt }));
    }
    setIsCreating(false);
    setIsPublic(prompt.isPublic === true);
    setCategoryIsNew(false);
    loadPromptTranslations(prompt.id);
  };

  const loadPromptTranslations = async (promptId: string) => {
    try {
      const trans = await getPromptTranslations(promptId);
      const map: Record<string, { name: string; description: string }> = {};
      for (const t of trans) {
        map[t.languageCode] = { name: t.name, description: t.description || '' };
      }
      setPromptTranslations(map);
    } catch {
      setPromptTranslations({});
    }
  };

  const handleAutoTranslatePrompt = async () => {
    if (!editingPrompt || isCreating) return;
    setIsTranslatingPrompt(true);
    try {
      const newTrans = { ...promptTranslations };
      for (const lang of SUPPORTED_LANGUAGES) {
        if (lang.code === 'en-US') continue;
        try {
          const results = await autoTranslatePrompts(
            [{ id: editingPrompt.id, name: editingPrompt.name, description: editingPrompt.description || '' }],
            lang.code
          );
          if (results.length > 0) {
            newTrans[lang.code] = { name: results[0].name, description: results[0].description || '' };
          }
        } catch (err) {
          console.error(`Translation to ${lang.code} failed:`, err);
        }
      }
      setPromptTranslations(newTrans);
    } catch (error) {
      console.error('Auto-translate failed:', error);
      alert(`Translation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsTranslatingPrompt(false);
    }
  };

  const handleTranslationChange = (lang: LanguageCode, field: 'name' | 'description', value: string) => {
    setPromptTranslations(prev => {
      const next = { ...prev };
      if (!next[lang]) next[lang] = { name: '', description: '' };
      next[lang] = { ...next[lang], [field]: value };
      return next;
    });
  };

  const handleSaveTranslations = async () => {
    if (!editingPrompt || isCreating) return;
    setIsSavingTranslations(true);
    try {
      const trans: PromptTranslation[] = [];
      for (const [langCode, data] of Object.entries(promptTranslations)) {
        if (data.name.trim()) {
          trans.push({
            promptId: editingPrompt.id,
            languageCode: langCode,
            name: data.name,
            description: data.description || '',
          });
        }
      }
      if (trans.length > 0) {
        await savePromptTranslationsBatch(trans);
      }
      alert('Translations saved.');
    } catch (error) {
      console.error('Failed to save translations:', error);
      alert(`Failed to save translations: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsSavingTranslations(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, field: 'previewImage' | 'referenceImage') => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const timestamp = Date.now();
      const fileExtension = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const fileName = `${field}_${timestamp}.${fileExtension}`;
      const filePath = `${userId}/${fileName}`;

      if (field === 'referenceImage') {
        const reader = new FileReader();
        reader.onload = async (event) => {
          try {
            const img = new Image();
            img.onload = async () => {
              const canvas = document.createElement('canvas');
              canvas.width = img.width;
              canvas.height = img.height;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Failed to get canvas context');

              ctx.drawImage(img, 0, 0);

              canvas.toBlob(async (blob) => {
                if (!blob) throw new Error('Failed to convert image to JPG');

                const jpgFileName = `${field}_${timestamp}.jpg`;
                const jpgFilePath = `${userId}/${jpgFileName}`;

                const { error: uploadError } = await supabase.storage
                  .from('prompt-images')
                  .upload(jpgFilePath, blob, {
                    cacheControl: '3600',
                    upsert: false,
                    contentType: 'image/jpeg'
                  });

                if (uploadError) throw uploadError;

                const { data: { publicUrl } } = supabase.storage
                  .from('prompt-images')
                  .getPublicUrl(jpgFilePath);

                setEditingPrompt(prev => prev ? { ...prev, [field]: publicUrl } : null);
              }, 'image/jpeg', 0.92);
            };

            img.onerror = () => {
              throw new Error('Failed to load image');
            };

            img.src = event.target?.result as string;
          } catch (error) {
            console.error('Error processing image:', error);
            alert('Failed to process image. Please try again.');
          }
        };

        reader.onerror = () => {
          alert('Failed to read image file. Please try again.');
        };

        reader.readAsDataURL(file);
      } else {
        const reader = new FileReader();
        reader.onload = async (event) => {
          try {
            const img = new Image();
            img.onload = async () => {
              const canvas = document.createElement('canvas');
              canvas.width = img.width;
              canvas.height = img.height;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Failed to get canvas context');

              ctx.drawImage(img, 0, 0);

              canvas.toBlob(async (blob) => {
                if (!blob) throw new Error('Failed to convert image to JPG');

                const { error: uploadError } = await supabase.storage
                  .from('prompt-images')
                  .upload(filePath, blob, {
                    cacheControl: '3600',
                    upsert: false,
                    contentType: 'image/jpeg'
                  });

                if (uploadError) throw uploadError;

                const { data: { publicUrl } } = supabase.storage
                  .from('prompt-images')
                  .getPublicUrl(filePath);

                setEditingPrompt(prev => prev ? { ...prev, [field]: publicUrl } : null);
              }, 'image/jpeg', 0.92);
            };

            img.onerror = () => {
              throw new Error('Failed to load image');
            };

            img.src = event.target?.result as string;
          } catch (error) {
            console.error('Error processing image:', error);
            alert('Failed to process image. Please try again.');
          }
        };

        reader.onerror = () => {
          alert('Failed to read image file. Please try again.');
        };

        reader.readAsDataURL(file);
      }
    } catch (error) {
      console.error('Error uploading image:', error);
      alert('Failed to upload image. Please try again.');
    }
  };

  const togglePromptForEvent = (prompt: Prompt) => {
    if (!eventId) return;
    const exists = eventModePrompts.find(p => p.id === prompt.id);
    if (exists) {
      setEventModePrompts(eventModePrompts.filter(p => p.id !== prompt.id));
    } else {
      setEventModePrompts([...eventModePrompts, prompt]);
    }
  };

  const handleSave = async () => {
    if (!editingPrompt) return;

    try {
      if (isCreating) {
        const { error } = await supabase.from('prompts').insert({
          name: editingPrompt.name,
          description: editingPrompt.description,
          category: editingPrompt.category,
          prompt_text: editingPrompt.promptText,
          preview_image_url: editingPrompt.previewImage || '',
          reference_image_url: (editingPrompt.referenceImages && editingPrompt.referenceImages.length > 0) ? editingPrompt.referenceImages[0].url : null,
          reference_images: editingPrompt.referenceImages && editingPrompt.referenceImages.length > 0 ? editingPrompt.referenceImages : null,
          reference_strength: editingPrompt.referenceStrength ?? 30,
          tags: editingPrompt.tags,
          is_active: editingPrompt.isActive,
          is_public: isPublic,
          user_id: userId,
          custom_fields: editingPrompt.customFields || null,
          mode: editingPrompt.mode || 'photo',
          subcategory: editingPrompt.subcategory || null,
          updated_at: new Date().toISOString(),
        });

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('prompts')
          .update({
            name: editingPrompt.name,
            description: editingPrompt.description,
            category: editingPrompt.category,
            prompt_text: editingPrompt.promptText,
            preview_image_url: editingPrompt.previewImage || '',
            reference_image_url: (editingPrompt.referenceImages && editingPrompt.referenceImages.length > 0) ? editingPrompt.referenceImages[0].url : null,
            reference_images: editingPrompt.referenceImages && editingPrompt.referenceImages.length > 0 ? editingPrompt.referenceImages : null,
            reference_strength: editingPrompt.referenceStrength ?? 30,
            tags: editingPrompt.tags,
            is_active: editingPrompt.isActive,
            is_public: isPublic,
            custom_fields: editingPrompt.customFields || null,
            mode: editingPrompt.mode || 'photo',
            subcategory: editingPrompt.subcategory || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', editingPrompt.id);

        if (error) throw error;
      }

      setEditingPrompt(null);
      setIsCreating(false);
      setCategoryIsNew(false);
      loadPrompts();
    } catch (error: any) {
      console.error('Error saving prompt:', error);
      alert(`Failed to save prompt: ${error.message || 'Unknown error'}`);
    }
  };

  const handleDelete = async (promptId: string) => {
    if (!confirm('Are you sure you want to delete this prompt? This cannot be undone.')) return;

    try {
      // Check if prompt is used in any events
      const { data: eventUsageData, error: eventUsageError } = await supabase
        .from('event_prompts')
        .select('event_id, events(name)')
        .eq('prompt_id', promptId)
        .limit(5);

      if (eventUsageError) throw eventUsageError;

      if (eventUsageData && eventUsageData.length > 0) {
        const eventNames = eventUsageData.map((ep: any) => ep.events?.name || 'Unknown Event').join(', ');
        const additionalCount = eventUsageData.length > 1 ? ` and ${eventUsageData.length - 1} other event(s)` : '';
        alert(
          `Cannot delete this prompt because it is currently being used in the following event(s):\n\n${eventNames}${additionalCount}\n\nPlease remove the prompt from these events first before deleting it.`
        );
        return;
      }

      const { error } = await supabase.from('prompts').delete().eq('id', promptId);

      if (error) throw error;

      loadPrompts();
    } catch (error) {
      console.error('Error deleting prompt:', error);
      alert('Failed to delete prompt');
    }
  };

  const addTagToPrompt = (tag: string) => {
    if (!editingPrompt) return;
    if (!editingPrompt.tags.includes(tag)) {
      setEditingPrompt({
        ...editingPrompt,
        tags: [...editingPrompt.tags, tag],
      });
    }
  };

  const removeTagFromPrompt = (tag: string) => {
    if (!editingPrompt) return;
    setEditingPrompt({
      ...editingPrompt,
      tags: editingPrompt.tags.filter(t => t !== tag),
    });
  };

  const handleTestPrompt = (prompt: Prompt) => {
    setTestingPrompt(prompt);
    setTestSourceImage('');
    setTestReferenceImage('');
    setTestGeneratedImage('');
    setGenerationError('');
  };

  const handleTestImageUpload = (e: React.ChangeEvent<HTMLInputElement>, field: 'source' | 'reference') => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (field === 'source') {
          setTestSourceImage(reader.result as string);
        } else {
          setTestReferenceImage(reader.result as string);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRunTest = async () => {
    if (!testingPrompt || !testSourceImage) return;

    const creditCheck = await checkCreditAvailability(userId, 'image');
    if (!creditCheck.available) {
      setGenerationError(creditCheck.reason || 'Insufficient image credits. Please purchase more credits to test this prompt.');
      return;
    }

    setIsGenerating(true);
    setGenerationError('');
    setTestGeneratedImage('');

    try {
      const settings = await getGlobalSettings();

      if (!settings.geminiEnabled) {
        throw new Error('Gemini AI is not enabled. Please enable it in Settings.');
      }

      const referenceImage = testReferenceImage || testingPrompt.referenceImage || undefined;
      const referenceImages = testingPrompt.referenceImages;

      const generatedImage = await generateBoothImage(
        testSourceImage,
        testingPrompt.promptText,
        referenceImage,
        'square',
        settings.geminiModel || 'gemini-3.1-flash-image-preview',
        settings.geminiResolution || '1K',
        referenceImages
      );

      const consumeResult = await consumeCredit(userId, 1);
      if (!consumeResult.success) {
        console.warn('Failed to consume credit, but image was generated:', consumeResult.error);
      }

      try {
        await maybeSendLowCreditWarning({
          userId,
          eventName: 'Prompt Library',
        });
      } catch (err) {
        console.error('Failed to check credits for warning:', err);
      }

      setTestGeneratedImage(generatedImage);
      await checkUserCredits();
    } catch (error: any) {
      console.error('Test generation error:', error);
      setGenerationError(error.message || 'Failed to generate image');
    } finally {
      setIsGenerating(false);
    }
  };

  const closeTestModal = () => {
    setTestingPrompt(null);
    setTestSourceImage('');
    setTestReferenceImage('');
    setTestGeneratedImage('');
    setGenerationError('');
  };


  if (editingPrompt) {
    return (
      <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
        <div className="bg-white border-2 border-slate-300 rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
          <div className="p-4 md:p-6 border-b-2 border-slate-300 flex justify-between items-center sticky top-0 bg-white z-10">
            <h2 className="text-xl md:text-2xl font-bold text-slate-900">
              {isCreating ? 'Create New Prompt' : 'Edit Prompt'}
            </h2>
            <button
              onClick={() => { setEditingPrompt(null); setIsCreating(false); setCategoryIsNew(false); }}
              className="text-slate-600 hover:text-slate-900 text-2xl flex-shrink-0"
            >
              ×
            </button>
          </div>

          <div className="p-4 md:p-6 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-bold text-slate-900 mb-2">Prompt Name *</label>
                <input
                  type="text"
                  value={editingPrompt.name}
                  onChange={(e) => setEditingPrompt({ ...editingPrompt, name: e.target.value })}
                  className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700"
                  placeholder="Candy Cane Christmas"
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900 mb-2">Category *</label>
                <select
                  value={categoryIsNew ? '__new__' : (allCategories.includes(editingPrompt.category) ? editingPrompt.category : (editingPrompt.category ? '__new__' : ''))}
                  onChange={(e) => {
                    if (e.target.value === '__new__') {
                      setCategoryIsNew(true);
                      setEditingPrompt({ ...editingPrompt, category: '' });
                    } else {
                      setCategoryIsNew(false);
                      setEditingPrompt({ ...editingPrompt, category: e.target.value });
                    }
                  }}
                  className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700 bg-white"
                >
                  <option value="">-- Select a category --</option>
                  {allCategories.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                  <option value="__new__">+ Type a new category...</option>
                </select>
                {categoryIsNew && (
                  <input
                    type="text"
                    value={editingPrompt.category}
                    onChange={(e) => setEditingPrompt({ ...editingPrompt, category: e.target.value })}
                    className="w-full mt-2 px-4 py-3 border-2 border-green-500 rounded-lg focus:outline-none focus:border-green-700"
                    placeholder="Enter new category name"
                    autoFocus
                  />
                )}
                <p className="text-xs text-slate-500 mt-1">
                  Select from existing categories or create a new one
                  {allCategories.length > 0 && ` (${allCategories.length} existing)`}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-900 mb-2">Description (Optional)</label>
              <input
                type="text"
                value={editingPrompt.description}
                onChange={(e) => setEditingPrompt({ ...editingPrompt, description: e.target.value })}
                className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700"
                placeholder="Candycane portrait Studio"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-bold text-slate-900 mb-2">Mode</label>
                <select
                  value={editingPrompt.mode || 'photo'}
                  onChange={(e) => {
                    const mode = e.target.value as 'photo' | 'sticker' | 'video' | 'card';
                    if (mode === 'card' && !(editingPrompt.customFields || []).some(isCardLayoutField)) {
                      // First switch to Trading card: start from the default card fields and layout.
                      const existing = withoutCardLayout(editingPrompt.customFields || []);
                      const defaults = defaultCardFields();
                      setEditingPrompt({
                        ...editingPrompt,
                        mode,
                        customFields: existing.length > 0 ? [...existing, ...defaults.filter(isCardLayoutField)] : defaults,
                        promptText: editingPrompt.promptText?.trim() ? editingPrompt.promptText : DEFAULT_CARD_PROMPT_TEXT,
                      });
                      return;
                    }
                    setEditingPrompt({ ...editingPrompt, mode });
                  }}
                  className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700 bg-white"
                >
                  <option value="photo">Photo</option>
                  <option value="sticker">Sticker</option>
                  <option value="card">Trading card</option>
                  <option value="video">Video (coming soon)</option>
                </select>
                <p className="text-xs text-slate-500 mt-1">Determines which kiosk mode this prompt appears in. Sticker prompts produce transparent PNGs with no background.</p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900 mb-2">Subcategory (Optional)</label>
                <input
                  type="text"
                  value={editingPrompt.subcategory || ''}
                  onChange={(e) => setEditingPrompt({ ...editingPrompt, subcategory: e.target.value })}
                  className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700"
                  placeholder="e.g. Holiday, Portrait, Abstract"
                />
                <p className="text-xs text-slate-500 mt-1">Free-text subcategory for further grouping within a mode</p>
              </div>
            </div>

            <div>
              <PromptEditor
                customFields={editingPrompt.customFields || []}
                onCustomFieldsChange={(fields) => setEditingPrompt({ ...editingPrompt, customFields: fields })}
                promptText={editingPrompt.promptText}
                onPromptTextChange={(text) => setEditingPrompt({ ...editingPrompt, promptText: text })}
              />
            </div>

            {editingPrompt.mode === 'card' && (
              <CardLayoutEditor
                fields={editingPrompt.customFields || []}
                onFieldsChange={(fields) => setEditingPrompt({ ...editingPrompt, customFields: fields })}
                promptText={editingPrompt.promptText || ''}
                onPromptTextChange={(text) => setEditingPrompt({ ...editingPrompt, promptText: text })}
                promptId={editingPrompt.id || undefined}
              />
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-bold text-slate-900 mb-2 flex items-center gap-2">
                  <ImageIcon size={16} />
                  Kiosk Thumbnail *
                </label>
                {editingPrompt.previewImage ? (
                  <div className="relative">
                    <img
                      src={editingPrompt.previewImage}
                      alt="Kiosk Thumbnail"
                      className="w-full aspect-video object-cover rounded-lg border-2 border-slate-300"
                    />
                    <button
                      onClick={() => setEditingPrompt({ ...editingPrompt, previewImage: '' })}
                      className="absolute top-2 right-2 p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg shadow-lg"
                      title="Remove image"
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <label className="cursor-pointer block">
                    <div className="w-full aspect-video border-2 border-dashed border-slate-300 rounded-lg flex flex-col items-center justify-center hover:border-green-700 hover:bg-green-50 transition-colors">
                      <Upload size={32} className="text-slate-400 mb-2" />
                      <span className="text-sm text-slate-600">Click to Upload</span>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleImageUpload(e, 'previewImage')}
                      className="hidden"
                    />
                  </label>
                )}
                <p className="text-xs text-slate-500 mt-2">This image appears in the kiosk style selector</p>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900 mb-2 flex items-center gap-2">
                  <ImageIcon size={16} />
                  AI Style References (Optional)
                </label>

                <div className="space-y-3">
                  <div className="flex items-center gap-2 p-2 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-xs font-semibold text-slate-600 flex-shrink-0">Default Strength</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={editingPrompt.referenceStrength ?? 30}
                      onChange={(e) => setEditingPrompt({ ...editingPrompt, referenceStrength: parseInt(e.target.value) })}
                      className="flex-1 accent-green-700"
                    />
                    <span className="text-xs font-bold text-slate-900 w-10 text-right">{editingPrompt.referenceStrength ?? 30}%</span>
                  </div>

                  {(editingPrompt.referenceImages || []).map((ref, idx) => (
                    <div key={idx} className="flex flex-wrap gap-3 items-start p-3 border-2 border-slate-200 rounded-lg">
                      <div className="relative flex-shrink-0">
                        <img
                          src={ref.url}
                          alt={`Reference ${idx + 1}`}
                          className="w-20 h-20 object-cover rounded-lg border border-slate-300"
                        />
                        <button
                          onClick={() => {
                            const newRefs = (editingPrompt.referenceImages || []).filter((_, i) => i !== idx);
                            setEditingPrompt({ ...editingPrompt, referenceImages: newRefs });
                          }}
                          className="absolute -top-1 -right-1 p-1 bg-red-600 hover:bg-red-700 text-white rounded-full shadow-lg"
                          title="Remove reference"
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-semibold text-slate-700">Ref {idx + 1} Strength</span>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={ref.strength ?? editingPrompt.referenceStrength ?? 30}
                            onChange={(e) => {
                              const newRefs = [...(editingPrompt.referenceImages || [])];
                              newRefs[idx] = { ...newRefs[idx], strength: parseInt(e.target.value) };
                              setEditingPrompt({ ...editingPrompt, referenceImages: newRefs });
                            }}
                            className="flex-1 accent-green-700"
                          />
                          <span className="text-xs font-bold text-slate-900 w-10 text-right">{ref.strength ?? editingPrompt.referenceStrength ?? 30}%</span>
                        </div>
                      </div>
                      <div className="basis-full">
                        <ReferenceRoleFields
                          index={idx}
                          value={ref}
                          onChange={(patch) => {
                            const newRefs = [...(editingPrompt.referenceImages || [])];
                            const merged: any = { ...newRefs[idx], ...patch };
                            for (const k of ['role', 'roleLabel', 'roleNote']) if (merged[k] === undefined) delete merged[k];
                            newRefs[idx] = merged;
                            setEditingPrompt({ ...editingPrompt, referenceImages: newRefs });
                          }}
                        />
                      </div>
                    </div>
                  ))}

                  {(!editingPrompt.referenceImages || editingPrompt.referenceImages.length === 0) ? (
                    <label className="cursor-pointer block">
                      <div className="w-full border-2 border-dashed border-slate-300 rounded-lg flex flex-col items-center justify-center py-4 hover:border-green-700 hover:bg-green-50 transition-colors">
                        <Upload size={24} className="text-slate-400 mb-1" />
                        <span className="text-sm text-slate-600">Click to Upload Style Reference</span>
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file || !editingPrompt) return;
                          try {
                            const timestamp = Date.now();
                            const reader = new FileReader();
                            reader.onload = async (event) => {
                              try {
                                const img = new Image();
                                img.onload = async () => {
                                  const canvas = document.createElement('canvas');
                                  canvas.width = img.width;
                                  canvas.height = img.height;
                                  const ctx = canvas.getContext('2d');
                                  if (!ctx) throw new Error('Failed to get canvas context');
                                  ctx.drawImage(img, 0, 0);
                                  canvas.toBlob(async (blob) => {
                                    if (!blob) throw new Error('Failed to convert image to JPG');
                                    const fileName = `reference_${timestamp}.jpg`;
                                    const filePath = `${userId}/${fileName}`;
                                    const { error: uploadError } = await supabase.storage
                                      .from('prompt-images')
                                      .upload(filePath, blob, {
                                        cacheControl: '3600',
                                        upsert: false,
                                        contentType: 'image/jpeg'
                                      });
                                    if (uploadError) throw uploadError;
                                    const { data: { publicUrl } } = supabase.storage
                                      .from('prompt-images')
                                      .getPublicUrl(filePath);
                                    const newRef = { url: publicUrl, strength: editingPrompt.referenceStrength ?? 30 };
                                    setEditingPrompt({ ...editingPrompt, referenceImages: [newRef] });
                                  }, 'image/jpeg', 0.92);
                                };
                                img.onerror = () => { throw new Error('Failed to load image'); };
                                img.src = event.target?.result as string;
                              } catch (error) {
                                console.error('Error processing image:', error);
                                alert('Failed to process image. Please try again.');
                              }
                            };
                            reader.onerror = () => { alert('Failed to read image file. Please try again.'); };
                            reader.readAsDataURL(file);
                          } catch (error) {
                            console.error('Error uploading reference:', error);
                            alert('Failed to upload reference image. Please try again.');
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full flex items-center justify-center gap-2 py-3 border-2 border-dashed border-green-700 rounded-lg text-green-700 hover:bg-green-50 transition-colors font-medium text-sm"
                    >
                      <Plus size={18} />
                      Add Additional Reference Image
                    </button>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file || !editingPrompt) return;
                      e.target.value = '';
                      try {
                        const timestamp = Date.now();
                        const reader = new FileReader();
                        reader.onload = async (event) => {
                          try {
                            const img = new Image();
                            img.onload = async () => {
                              const canvas = document.createElement('canvas');
                              canvas.width = img.width;
                              canvas.height = img.height;
                              const ctx = canvas.getContext('2d');
                              if (!ctx) throw new Error('Failed to get canvas context');
                              ctx.drawImage(img, 0, 0);
                              canvas.toBlob(async (blob) => {
                                if (!blob) throw new Error('Failed to convert image to JPG');
                                const fileName = `reference_${timestamp}.jpg`;
                                const filePath = `${userId}/${fileName}`;
                                const { error: uploadError } = await supabase.storage
                                  .from('prompt-images')
                                  .upload(filePath, blob, {
                                    cacheControl: '3600',
                                    upsert: false,
                                    contentType: 'image/jpeg'
                                  });
                                if (uploadError) throw uploadError;
                                const { data: { publicUrl } } = supabase.storage
                                  .from('prompt-images')
                                  .getPublicUrl(filePath);
                                const newRef = { url: publicUrl, strength: editingPrompt.referenceStrength ?? 30 };
                                const currentRefs = editingPrompt.referenceImages || [];
                                setEditingPrompt({ ...editingPrompt, referenceImages: [...currentRefs, newRef] });
                              }, 'image/jpeg', 0.92);
                            };
                            img.onerror = () => { throw new Error('Failed to load image'); };
                            img.src = event.target?.result as string;
                          } catch (error) {
                            console.error('Error processing image:', error);
                            alert('Failed to process image. Please try again.');
                          }
                        };
                        reader.onerror = () => { alert('Failed to read image file. Please try again.'); };
                        reader.readAsDataURL(file);
                      } catch (error) {
                        console.error('Error uploading reference:', error);
                        alert('Failed to upload reference image. Please try again.');
                      }
                    }}
                    className="hidden"
                  />
                </div>
                <p className="text-xs text-slate-500 mt-2">Upload sample photos that define the visual style for the AI to mimic. Each reference can have its own strength weighting.</p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-900 mb-2">Tags</label>
              <div className="flex flex-wrap gap-2 mb-3">
                {editingPrompt.tags.map(tag => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-3 py-1 bg-green-700/20 text-green-800 rounded-full text-sm"
                  >
                    {tag}
                    <button
                      onClick={() => removeTagFromPrompt(tag)}
                      className="hover:text-green-900"
                    >
                      <X size={14} />
                    </button>
                  </span>
                ))}
              </div>
              <input
                type="text"
                onKeyPress={(e) => {
                  if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                    addTagToPrompt(e.currentTarget.value.trim().replace(/\b\w/g, c => c.toUpperCase()));
                    e.currentTarget.value = '';
                  }
                }}
                className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700"
                placeholder="Type tag and press Enter"
              />
            </div>

            <div className="space-y-3">
              <label className="block text-sm font-bold text-slate-900">Visibility</label>
              <div className="flex flex-col sm:flex-row gap-3">
                <label className="flex items-center gap-3 cursor-pointer p-4 border-2 rounded-lg transition-all hover:border-green-700 flex-1"
                  style={{ borderColor: !isPublic ? '#15803d' : '#cbd5e1' }}>
                  <input
                    type="radio"
                    name="visibility"
                    checked={!isPublic}
                    onChange={() => setIsPublic(false)}
                    className="w-5 h-5 text-green-700 flex-shrink-0"
                  />
                  <div>
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <Lock size={16} />
                      Private
                    </div>
                    <p className="text-xs text-slate-600 mt-1">Only available to you</p>
                  </div>
                </label>
                <label className="flex items-center gap-3 cursor-pointer p-4 border-2 rounded-lg transition-all hover:border-green-700 flex-1"
                  style={{ borderColor: isPublic ? '#15803d' : '#cbd5e1' }}>
                  <input
                    type="radio"
                    name="visibility"
                    checked={isPublic}
                    onChange={() => setIsPublic(true)}
                    className="w-5 h-5 text-green-700 flex-shrink-0"
                  />
                  <div>
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <Globe size={16} />
                      Public
                    </div>
                    <p className="text-xs text-slate-600 mt-1">Available to all users</p>
                  </div>
                </label>
              </div>
            </div>

            {/* Translations Section - only for existing prompts */}
            {!isCreating && (
              <div className="border-2 border-slate-200 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowTranslations(!showTranslations)}
                  className="w-full flex items-center justify-between p-4 bg-slate-50 hover:bg-slate-100 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <Languages size={18} className="text-slate-700" />
                    <span className="text-sm font-bold text-slate-900">Translations</span>
                  </div>
                  {showTranslations ? <ChevronUp size={20} className="text-slate-600" /> : <ChevronDown size={20} className="text-slate-600" />}
                </button>
                {showTranslations && (
                  <div className="p-4 space-y-4">
                    <p className="text-xs text-slate-600">
                      Provide translated names and descriptions for this prompt in other languages. These appear on the kiosk when the event's kiosk language is set to that language.
                    </p>
                    <button
                      onClick={handleAutoTranslatePrompt}
                      disabled={isTranslatingPrompt}
                      className="flex items-center gap-2 px-4 py-2 bg-green-700 hover:bg-green-800 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium transition-colors"
                    >
                      {isTranslatingPrompt ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          Translating...
                        </>
                      ) : (
                        <>
                          <Sparkles size={16} />
                          Auto-Translate
                        </>
                      )}
                    </button>
                    {SUPPORTED_LANGUAGES.filter(l => l.code !== 'en-US').map((lang) => (
                      <div key={lang.code} className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div>
                          <label className="text-xs text-slate-500 font-medium">{lang.nativeLabel} Name</label>
                          <input
                            type="text"
                            value={promptTranslations[lang.code]?.name || ''}
                            onChange={(e) => handleTranslationChange(lang.code, 'name', e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-green-700 text-sm"
                            placeholder={editingPrompt.name}
                          />
                        </div>
                        <div>
                          <label className="text-xs text-slate-500 font-medium">{lang.nativeLabel} Description</label>
                          <input
                            type="text"
                            value={promptTranslations[lang.code]?.description || ''}
                            onChange={(e) => handleTranslationChange(lang.code, 'description', e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-green-700 text-sm"
                            placeholder={editingPrompt.description || ''}
                          />
                        </div>
                      </div>
                    ))}
                    <button
                      onClick={handleSaveTranslations}
                      disabled={isSavingTranslations}
                      className="flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium transition-colors"
                    >
                      {isSavingTranslations ? (
                        <>
                          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Save size={16} />
                          Save Translations
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-4">
              <LoadingButton
                onClick={handleSave} loadingText="Saving…"
                disabled={!editingPrompt.name || !editingPrompt.promptText || !editingPrompt.previewImage}
                className="flex-1 py-3 bg-green-700 hover:bg-green-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg font-bold flex items-center justify-center gap-2"
              >
                <Save size={18} />
                {isCreating ? 'Create Prompt' : 'Update Prompt'}
              </LoadingButton>
              <button
                onClick={() => { setEditingPrompt(null); setIsCreating(false); setCategoryIsNew(false); }}
                className="sm:px-8 py-3 bg-slate-200 hover:bg-slate-300 text-slate-900 rounded-lg font-bold"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white border-2 border-slate-300 rounded-2xl w-full max-w-7xl max-h-[90vh] flex flex-col">
        <div className="p-4 md:p-6 border-b-2 border-slate-300 flex justify-between items-start gap-4 flex-shrink-0">
          <div className="min-w-0 flex-1">
            <h2 className="text-xl md:text-2xl font-bold text-slate-900 truncate">
              {eventId ? 'Browse Prompt Library' : 'Prompt Library'}
              <span className="ml-2 text-sm font-normal text-slate-500">{totalCount} total</span>
              {!eventId && privateCategories.size > 0 && (
                <span className="ml-2 text-xs font-normal text-amber-600">
                  ({prompts.filter(p => p.isPublic && !privateCategories.has(p.category)).length} public)
                </span>
              )}
            </h2>
            <p className="text-sm md:text-base text-slate-600 mt-1">
              {eventId ? 'Select prompts to add to your event' : 'Manage AI prompts for your events'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-green-700 hover:bg-green-800 text-white rounded-lg font-bold flex-shrink-0"
          >
            Finished
          </button>
        </div>

        <div className="p-4 md:p-6 space-y-4 flex-shrink-0 border-b-2 border-slate-300">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 relative">
              <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-slate-400" size={20} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search prompts..."
                className="w-full pl-12 pr-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700"
              />
            </div>
            <div className="flex gap-3">
              <div ref={categoryFilterRef} className="relative flex-1 sm:flex-none sm:min-w-[180px]">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={isCategoryFilterOpen}
                  onClick={() => setIsCategoryFilterOpen(!isCategoryFilterOpen)}
                  className="w-full px-4 py-3 border-2 border-slate-300 rounded-lg focus:outline-none focus:border-green-700 bg-white text-slate-900 font-medium flex items-center justify-between gap-3"
                >
                  <span className="truncate">{selectedCategory || 'All Categories'}</span>
                  {isCategoryFilterOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                </button>
                {isCategoryFilterOpen && (
                  <div
                    role="listbox"
                    aria-label="Prompt categories"
                    className="absolute left-0 right-0 top-full mt-1 max-h-60 overflow-y-auto overscroll-contain rounded-lg border-2 border-slate-300 bg-white py-1 shadow-xl z-20"
                  >
                    {['', ...allCategories].map(category => (
                      <button
                        key={category || 'all'}
                        type="button"
                        role="option"
                        aria-selected={selectedCategory === category}
                        onClick={() => {
                          setSelectedCategory(category);
                          setIsCategoryFilterOpen(false);
                        }}
                        className={`w-full px-4 py-2 text-left text-sm font-medium transition-colors ${
                          selectedCategory === category
                            ? 'bg-green-700 text-white'
                            : 'text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        {category || 'All Categories'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                onClick={handleCreateNew}
                className="px-4 sm:px-6 py-3 bg-green-700 hover:bg-green-800 text-white rounded-lg font-bold flex items-center gap-2 whitespace-nowrap"
              >
                <Plus size={18} />
                <span className="hidden sm:inline">New Prompt</span>
                <span className="sm:hidden">New</span>
              </button>
            </div>
          </div>

          {allTags.length > 0 && (
            <div className="border-2 border-slate-300 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setIsTagFilterOpen(!isTagFilterOpen)}
                className="w-full flex items-center justify-between p-3 bg-slate-100 hover:bg-slate-200 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Tag size={16} className="text-slate-700" />
                  <span className="text-sm font-bold text-slate-900">
                    Filter by Tags {selectedTags.length > 0 && `(${selectedTags.length} selected)`}
                  </span>
                </div>
                {isTagFilterOpen ? (
                  <ChevronUp className="text-slate-700" size={20} />
                ) : (
                  <ChevronDown className="text-slate-700" size={20} />
                )}
              </button>
              {isTagFilterOpen && (
                <div className="p-4 bg-white border-t-2 border-slate-300">
                  <div className="flex flex-wrap gap-2">
                    {allTags.map(tag => (
                      <button
                        key={tag}
                        onClick={() => toggleTag(tag)}
                        className={`px-3 py-1 rounded-full text-sm font-medium transition-all ${
                          selectedTags.includes(tag)
                            ? 'bg-green-700 text-white'
                            : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                        }`}
                      >
                        <Tag size={12} className="inline mr-1" />
                        {tag}
                      </button>
                    ))}
                  </div>
                  {selectedTags.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200">
                      <button
                        onClick={() => setSelectedTags([])}
                        className="text-sm text-red-600 hover:text-red-700 font-medium"
                      >
                        Clear all tags
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-6">
          {loading ? (
            <div className="text-center py-12">
              <div className="w-12 h-12 border-4 border-green-700 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
              <p className="text-slate-600">Loading prompts...</p>
            </div>
          ) : !searchQuery && !selectedCategory && selectedTags.length === 0 ? (
            <div className="space-y-4">
              <div className="bg-slate-50 border-2 border-slate-200 rounded-xl p-4">
                <p className="text-sm text-slate-600">
                  <span className="font-bold text-slate-900 text-base">{totalCount}</span> prompts in your library.
                  {privateCategories.size > 0 && (
                    <span className="text-amber-600 font-medium"> {prompts.filter(p => p.isPublic && !privateCategories.has(p.category)).length} visible to the public.</span>
                  )}
                  {' '}Select a category or tag to browse, or search above.
                </p>
              </div>
              <div className="bg-amber-50 border-2 border-amber-200 rounded-xl p-3 mb-4">
                <div className="flex items-start gap-2">
                  <EyeOff size={16} className="text-amber-700 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-800">
                    Click the lock icon on a category to hide it from the public library. Private categories are still available for use in events.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {allCategories.map(cat => {
                  const count = prompts.filter(p => p.category === cat).length;
                  const isPrivate = privateCategories.has(cat);
                  return (
                    <div
                      key={cat}
                      className="flex items-center justify-between p-4 bg-white border-2 border-slate-200 rounded-xl hover:border-green-700 hover:shadow-sm transition-all"
                    >
                      <button
                        onClick={() => setSelectedCategory(cat)}
                        className="flex items-center gap-2 flex-1 min-w-0 text-left"
                      >
                        <span className={`font-semibold truncate ${isPrivate ? 'text-slate-400' : 'text-slate-900'}`}>{cat}</span>
                        {isPrivate && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full text-xs font-medium shrink-0">
                            <Lock size={10} /> Private
                          </span>
                        )}
                        <span className="ml-1 text-sm font-medium text-slate-500 shrink-0">{count}</span>
                      </button>
                      <button
                        onClick={() => toggleCategoryPrivacy(cat)}
                        className={`ml-2 p-1.5 rounded-lg shrink-0 transition-colors ${isPrivate ? 'text-amber-600 hover:bg-amber-100' : 'text-slate-300 hover:bg-slate-100 hover:text-slate-500'}`}
                        title={isPrivate ? 'Make category public' : 'Make category private (hide from public library)'}
                      >
                        {isPrivate ? <Lock size={16} /> : <EyeOff size={16} />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : filteredPrompts.length === 0 ? (
            <div className="text-center py-12">
              <ImageIcon className="mx-auto mb-4 text-slate-400" size={48} />
              <p className="text-slate-600 text-lg">No prompts found</p>
              <p className="text-slate-500 text-sm mt-2">
                {searchQuery || selectedTags.length > 0 || selectedCategory
                  ? 'Try adjusting your filters'
                  : 'Create your first prompt to get started'}
              </p>
            </div>
          ) : (
            <>
              <p className="text-sm text-slate-600 mb-3">
                Showing {filteredPrompts.length} of {totalCount} prompts
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                {filteredPrompts.map(prompt => (
                <div
                  key={prompt.id}
                  className="bg-white border-2 border-slate-300 rounded-xl overflow-hidden hover:shadow-lg transition-all"
                >
                  <div className="relative aspect-video bg-slate-200">
                    {prompt.previewImage ? (
                      <img
                        src={prompt.previewImage}
                        alt={prompt.name}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <ImageIcon size={48} />
                      </div>
                    )}
                    {!prompt.isActive && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <span className="bg-red-600 text-white px-3 py-1 rounded-full text-sm font-bold">
                          Inactive
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="p-4">
                    <h3 className="font-bold text-slate-900 mb-1">{prompt.name}</h3>
                    <p className="text-sm text-slate-600 mb-2">{prompt.description}</p>
                    <div className="flex flex-wrap gap-1 mb-3">
                      {prompt.tags.map(tag => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 bg-slate-200 text-slate-700 rounded text-xs"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="text-xs text-slate-500 mb-3">
                      Used {prompt.usageCount} times
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {eventId && onAddToEvent ? (
                        (() => {
                          const isAdded = selectedPrompts.some(p => p.id === prompt.id);
                          return (
                            <button
                              onClick={() => {
                                onAddToEvent(prompt);
                              }}
                              className={`flex-1 py-2 rounded-lg font-medium text-sm flex items-center justify-center gap-1 ${
                                isAdded
                                  ? 'bg-slate-300 text-slate-700 cursor-default'
                                  : 'bg-green-700 hover:bg-green-800 text-white'
                              }`}
                              disabled={isAdded}
                            >
                              {isAdded ? (
                                <>
                                  <Check size={14} />
                                  Added to Event
                                </>
                              ) : (
                                <>
                                  <Plus size={14} />
                                  Add to Event
                                </>
                              )}
                            </button>
                          );
                        })()
                      ) : (
                        <>
                          <LoadingButton
                            onClick={() => handleEdit(prompt)} loadingText={<span className="hidden sm:inline">Loading…</span>}
                            className="flex-1 min-w-[100px] py-2 bg-slate-200 hover:bg-slate-300 text-slate-900 rounded-lg font-medium text-sm flex items-center justify-center gap-1"
                          >
                            <Edit2 size={14} />
                            <span className="hidden sm:inline">Edit</span>
                          </LoadingButton>
                          <button
                            onClick={() => handleTestPrompt(prompt)}
                            className="px-3 py-2 bg-green-100 hover:bg-green-200 text-green-800 rounded-lg font-medium text-sm flex items-center gap-1"
                            title="Test this prompt (uses 1 image credit)"
                          >
                            <Sparkles size={14} />
                            <span className="hidden md:inline text-xs">Test</span>
                          </button>
                          <LoadingButton
                            onClick={() => handleDelete(prompt.id)} loadingText={<span className="sr-only">Deleting…</span>}
                            className="px-3 py-2 bg-red-100 hover:bg-red-200 text-red-800 rounded-lg font-medium text-sm"
                            title="Delete prompt"
                          >
                            <Trash2 size={14} />
                          </LoadingButton>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Test Prompt Modal */}
      {testingPrompt && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
          <div className="bg-white border-2 border-slate-300 rounded-2xl w-full max-w-5xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 md:p-6 border-b-2 border-slate-300 sticky top-0 bg-white z-10">
              <div className="flex justify-between items-start gap-4 mb-4">
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg md:text-2xl font-bold text-slate-900 flex items-center gap-2">
                    <Sparkles className="text-green-700 flex-shrink-0" size={20} />
                    <span className="truncate">Test Prompt: {testingPrompt.name}</span>
                  </h2>
                  <p className="text-sm md:text-base text-slate-600 mt-1">Upload images to test this AI prompt</p>
                </div>
                <button
                  onClick={closeTestModal}
                  className="text-slate-600 hover:text-slate-900 text-2xl flex-shrink-0"
                >
                  ×
                </button>
              </div>

              <div className="bg-amber-50 border-2 border-amber-500 rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="text-amber-600 flex-shrink-0 mt-0.5" size={24} />
                  <div className="flex-1">
                    <h3 className="font-bold text-amber-900 text-base mb-1">
                      Testing This Prompt WILL Use 1 Image Credit
                    </h3>
                    <p className="text-sm text-amber-800">
                      Each test generation consumes one image credit from your account.
                      This is a real AI image generation and uses the same resources as creating photos in your events.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 md:p-6 space-y-6">
              <div className="bg-slate-50 p-4 rounded-lg border-2 border-slate-300">
                <h3 className="font-bold text-slate-900 mb-2">AI Prompt Text:</h3>
                <p className="text-sm text-slate-700 font-mono whitespace-pre-wrap">{testingPrompt.promptText}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-bold text-slate-900 mb-2 flex items-center gap-2">
                    <Upload size={16} />
                    Source Photo *
                  </label>
                  {testSourceImage ? (
                    <div className="relative">
                      <img
                        src={testSourceImage}
                        alt="Source"
                        className="w-full aspect-square object-cover rounded-lg border-2 border-slate-300"
                      />
                      <button
                        onClick={() => setTestSourceImage('')}
                        className="absolute top-2 right-2 p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg shadow-lg"
                        title="Remove image"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <label className="cursor-pointer block">
                      <div className="w-full aspect-square border-2 border-dashed border-slate-300 rounded-lg flex flex-col items-center justify-center hover:border-green-700 hover:bg-green-50 transition-colors">
                        <Upload size={48} className="text-slate-400 mb-2" />
                        <span className="text-sm text-slate-600">Upload a person photo</span>
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleTestImageUpload(e, 'source')}
                        className="hidden"
                      />
                    </label>
                  )}
                  <p className="text-xs text-slate-500 mt-2">This is the person photo to transform</p>
                </div>

                <div>
                  <label className="block text-sm font-bold text-slate-900 mb-2 flex items-center gap-2">
                    <ImageIcon size={16} />
                    Reference Image (Optional)
                  </label>
                  {testReferenceImage || testingPrompt.referenceImage ? (
                    <div className="relative">
                      <img
                        src={testReferenceImage || testingPrompt.referenceImage || ''}
                        alt="Reference"
                        className="w-full aspect-square object-contain rounded-lg border-2 border-slate-300 bg-slate-100"
                      />
                      {testReferenceImage && (
                        <button
                          onClick={() => setTestReferenceImage('')}
                          className="absolute top-2 right-2 p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg shadow-lg"
                          title="Remove image"
                        >
                          <X size={16} />
                        </button>
                      )}
                      {!testReferenceImage && testingPrompt.referenceImage && (
                        <div className="absolute bottom-2 left-2 bg-slate-900/75 text-white text-xs px-2 py-1 rounded">
                          Prompt's default reference
                        </div>
                      )}
                    </div>
                  ) : (
                    <label className="cursor-pointer block">
                      <div className="w-full aspect-square border-2 border-dashed border-slate-300 rounded-lg flex flex-col items-center justify-center hover:border-green-700 hover:bg-green-50 transition-colors">
                        <Upload size={48} className="text-slate-400 mb-2" />
                        <span className="text-sm text-slate-600">Upload style reference</span>
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleTestImageUpload(e, 'reference')}
                        className="hidden"
                      />
                    </label>
                  )}
                  <p className="text-xs text-slate-500 mt-2">
                    {testingPrompt.referenceImage && !testReferenceImage
                      ? 'Using prompt\'s default reference or upload a new one'
                      : 'Optional: Upload a style reference image'}
                  </p>
                </div>
              </div>

              {testGeneratedImage && (
                <div className="border-2 border-green-700 rounded-lg p-4 bg-green-50">
                  <h3 className="font-bold text-green-900 mb-3 flex items-center gap-2">
                    <Check size={18} />
                    Generated Result
                  </h3>
                  <img
                    src={testGeneratedImage}
                    alt="Generated"
                    className="w-full max-w-md mx-auto rounded-lg shadow-lg"
                  />
                </div>
              )}

              {generationError && (
                <div className="border-2 border-red-600 rounded-lg p-4 bg-red-50">
                  <h3 className="font-bold text-red-900 mb-2">Error</h3>
                  <p className="text-sm text-red-800">{generationError}</p>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-slate-300">
                <button
                  onClick={handleRunTest}
                  disabled={!testSourceImage || isGenerating}
                  className="flex-1 py-4 bg-green-700 hover:bg-green-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg font-bold"
                >
                  {isGenerating ? (
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span>Generating...</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1">
                      <div className="flex items-center gap-2">
                        <Sparkles size={18} />
                        <span>Generate Test Image</span>
                      </div>
                      <span className="text-xs font-normal opacity-90">
                        (Uses 1 Image Credit)
                      </span>
                    </div>
                  )}
                </button>
                <button
                  onClick={closeTestModal}
                  className="sm:px-8 py-3 bg-slate-200 hover:bg-slate-300 text-slate-900 rounded-lg font-bold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PromptLibrary;
