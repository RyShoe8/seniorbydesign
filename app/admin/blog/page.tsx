'use client';
import { AdminDialog, CollectionToolbar, matchesSearch, useAdminFeedback } from '@/components/admin/AdminTools';

import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import dynamic from 'next/dynamic';

const BlogBodyEditor = dynamic(() => import('@/components/admin/BlogBodyEditor').then(m => m.BlogBodyEditor), {
  loading: () => <p role="status">Loading the editor…</p>,
});

interface BlogPost {
  _id?: string;
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  featuredImage?: string;
  author: string;
  publishedAt?: string;
  previewToken?: string;
  createdAt?: string;
  updatedAt?: string;
}

export default function BlogManagement() {
  const notify = useAdminFeedback();
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editingPost, setEditingPost] = useState<BlogPost | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [featuredImageUrl, setFeaturedImageUrl] = useState<string>('');
  const [bodyHtml, setBodyHtml] = useState('');


  const fetchPosts = useCallback(async () => {
    setIsLoading(true);
    setLoadError('');
    try {
      const response = await fetch('/api/admin/blog');
      if (!response.ok) throw new Error('Could not load content. Please try Refresh.');
      const data = await response.json();
      setPosts(data);
    } catch (error) {
      setLoadError('Content could not be loaded. Please try Refresh.');
      notify(error instanceof Error ? error.message : 'Unable to complete this request. Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, [notify]);
  useEffect(() => { fetchPosts(); }, [fetchPosts]);

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this blog post?')) return;
    
    try {
      const response = await fetch(`/api/admin/blog/${id}`, {
        method: 'DELETE',
      });
      if (!response.ok) throw new Error('The request could not be completed. Your changes have not been saved.');
      if (response.ok) {
        fetchPosts();
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Unable to complete this request. Please try again.');
    }
  };

  const handleEdit = (post: BlogPost) => {
    setEditingPost(post);
    setFeaturedImageUrl(post.featuredImage || '');
    setBodyHtml(post.body || '');
    setShowForm(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingImage(true);
    try {
      const { compressImageFile } = await import('@/lib/client-image-compressor');
      const compressed = await compressImageFile(file, 500, 2400);

      const formData = new FormData();
      formData.append('file', compressed.file);
      formData.append('folder', 'blog');
      formData.append('spaceType', 'blog-featured');

      const response = await fetch('/api/admin/upload', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) throw new Error('The request could not be completed. Your changes have not been saved.');
      if (response.ok) {
        const data = await response.json();
        setFeaturedImageUrl(data.url);
      } else {
        notify('Failed to upload featured image');
      }
    } catch (error) {
      notify('Error uploading featured image');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);

    const bodyText = bodyHtml.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!bodyText) {
      notify('Body content is required.');
      return;
    }

    const data = {
      slug: formData.get('slug') as string,
      title: formData.get('title') as string,
      excerpt: formData.get('excerpt') as string,
      body: bodyHtml,
      featuredImage: featuredImageUrl || '',
      author: formData.get('author') as string,
      published: formData.get('published') === 'on',
    };

    if (saving) return;
    setSaving(true);
    try {
      const url = editingPost?._id 
        ? `/api/admin/blog/${editingPost._id}`
        : '/api/admin/blog';
      
      const response = await fetch(url, {
        method: editingPost?._id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      if (!response.ok) throw new Error('The request could not be completed. Your changes have not been saved.');
      if (response.ok) {
        notify('Changes saved.');
        fetchPosts();
        setShowForm(false);
        setEditingPost(null);
        setFeaturedImageUrl('');
        setBodyHtml('');
        (e.target as HTMLFormElement).reset();
      }
    } catch (error) {
      notify('Error saving blog post');
    } finally { setSaving(false); }
  };

  const handleCloseForm = () => {
    setShowForm(false);
    setEditingPost(null);
    setFeaturedImageUrl('');
    setBodyHtml('');
  };

  const copyPreviewLink = (post: BlogPost) => {
    if (!post.previewToken?.trim() || !post.slug) return;
    const url = `${window.location.origin}/blog/preview/${encodeURIComponent(post.slug)}/${post.previewToken}`;
    navigator.clipboard.writeText(url).then(
      () => notify('Preview link copied to clipboard'),
      () => notify('Could not copy link')
    );
  };

  // Drafts are the work in progress, so they come first. Each group keeps its newest-first order.
  const visibleItems = posts
    .filter(post => matchesSearch(query, post.title, post.author, post.excerpt))
    .sort((a, b) => Number(Boolean(a.publishedAt)) - Number(Boolean(b.publishedAt)));

  return (
    <div className="admin-page">
      <div className="admin-header">
        <h1>Journal & news</h1>
        <button
          onClick={() => {
            setShowForm(true);
            setEditingPost(null);
            setFeaturedImageUrl('');
            setBodyHtml('');
          }}
          className="btn"
        >
          Add Post
        </button>
      </div>

      <CollectionToolbar query={query} onQuery={setQuery} count={visibleItems.length} total={posts.length} label="posts" loading={isLoading} error={loadError} onRefresh={fetchPosts} />

      {showForm && (
        <AdminDialog busy={saving} title="Posts editor" onClose={() => setShowForm(false)}>
          <div className="admin-form-content">
            <h2>{editingPost ? 'Edit' : 'Add'} Blog Post</h2>
            <form onSubmit={handleFormSubmit}>
              <div className="form-group">
                <label htmlFor="title">Title *</label>
                <input
                  type="text"
                  id="title"
                  name="title"
                  required
                  defaultValue={editingPost?.title || ''}
                />
              </div>
              <div className="form-group">
                <label htmlFor="slug">Slug *</label>
                <input
                  type="text"
                  id="slug"
                  name="slug"
                  required
                  defaultValue={editingPost?.slug || ''}
                  placeholder="will-be-generated-from-title-if-empty"
                />
                <small style={{ color: 'var(--ws-muted)', fontSize: '14px' }}>
                  Leave empty to auto-generate from title
                </small>
              </div>
              <div className="form-group">
                <label htmlFor="excerpt">Excerpt *</label>
                <textarea
                  id="excerpt"
                  name="excerpt"
                  rows={3}
                  required
                  defaultValue={editingPost?.excerpt || ''}
                  placeholder="Brief description of the post"
                />
              </div>
              <div className="form-group">
                <label htmlFor="blog-body-editor">Body content *</label>
                <small
                  style={{
                    display: 'block',
                    color: 'var(--ws-muted)',
                    fontSize: '14px',
                    marginBottom: '0.5rem',
                  }}
                >
                  Use the toolbar for bold, headings, lists, links, and images (uploads to your media library).
                </small>
                <div id="blog-body-editor">
                  <BlogBodyEditor
                    key={editingPost?._id ?? 'new'}
                    documentKey={editingPost?._id ?? 'new'}
                    initialHtml={bodyHtml}
                    onChange={setBodyHtml}
                  />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="author">Author *</label>
                <input
                  type="text"
                  id="author"
                  name="author"
                  required
                  defaultValue={editingPost?.author || ''}
                />
              </div>
              <div className="form-group">
                <label htmlFor="featuredImageUpload">Featured Image</label>
                <input
                  type="file"
                  id="featuredImageUpload"
                  name="featuredImageUpload"
                  accept="image/*"
                  onChange={handleImageUpload}
                  disabled={uploadingImage}
                />
                {uploadingImage && <p className="upload-status">Uploading...</p>}
                {featuredImageUrl && (
                  <div className="image-preview">
                    <div style={{ position: 'relative', width: '300px', height: '200px', marginTop: '1rem' }}>
                      <Image 
                        src={featuredImageUrl} 
                        alt="Featured preview" 
                        fill
                        style={{ objectFit: 'cover', borderRadius: '4px' }}
                        unoptimized={featuredImageUrl.startsWith('http')}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-small btn-danger"
                      onClick={() => setFeaturedImageUrl('')}
                      style={{ marginTop: '0.5rem' }}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <input
                    type="checkbox"
                    name="published"
                    defaultChecked={!!editingPost?.publishedAt}
                  />
                  Publish immediately
                </label>
              </div>
              {editingPost && !editingPost.publishedAt && editingPost.previewToken && (
                <div className="form-group">
                  <p style={{ marginBottom: '0.5rem', fontSize: '14px', color: 'var(--ws-muted)' }}>
                    Share this draft with a secret preview link (not indexed by search engines).
                  </p>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() => copyPreviewLink(editingPost)}
                  >
                    Copy preview link
                  </button>
                </div>
              )}
              <div className="form-actions">
                <button type="submit" className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                <button 
                  type="button" 
                  className="btn-secondary" 
                  onClick={handleCloseForm}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </AdminDialog>
      )}

      {isLoading ? (
        <p>Loading...</p>
      ) : (
        <>
          <div className="admin-table-container">
            <table className="admin-table admin-table-desktop">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Author</th>
                  <th>Status</th>
                  <th>Date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {posts.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: 'var(--spacing-lg)' }}>
                      No blog posts yet. Click &quot;Add Post&quot; to create one.
                    </td>
                  </tr>
                ) : (
                  visibleItems.map((post) => (
                    <tr key={post._id}>
                      <td>{post.title}</td>
                      <td>{post.author}</td>
                      <td><span className={`admin-chip ${post.publishedAt ? 'good' : 'waiting'}`}>{post.publishedAt ? 'Published' : 'Draft'}</span></td>
                      <td>
                        {post.publishedAt 
                          ? new Date(post.publishedAt).toLocaleDateString()
                          : post.createdAt 
                          ? new Date(post.createdAt).toLocaleDateString()
                          : '-'}
                      </td>
                      <td>
                        <button onClick={() => handleEdit(post)} className="btn-small">Edit</button>
                        {!post.publishedAt && post.previewToken && (
                          <button
                            type="button"
                            onClick={() => copyPreviewLink(post)}
                            className="btn-small"
                          >
                            Copy preview link
                          </button>
                        )}
                        <button onClick={() => post._id && handleDelete(post._id)} className="btn-small btn-danger">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          
          <div className="blog-cards-mobile">
            {posts.length === 0 ? (
              <div className="blog-card-empty">
                No blog posts yet. Click &quot;Add Post&quot; to create one.
              </div>
            ) : (
              visibleItems.map((post) => (
                <div key={post._id} className="blog-card">
                  <div className="blog-card-content">
                    <div className="blog-card-field">
                      <span className="blog-card-label">Title:</span>
                      <span className="blog-card-value">{post.title}</span>
                    </div>
                    <div className="blog-card-field">
                      <span className="blog-card-label">Author:</span>
                      <span className="blog-card-value">{post.author}</span>
                    </div>
                    <div className="blog-card-field">
                      <span className="blog-card-label">Status:</span>
                      <span className={`admin-chip ${post.publishedAt ? 'good' : 'waiting'}`}>{post.publishedAt ? 'Published' : 'Draft'}</span>
                    </div>
                    <div className="blog-card-field">
                      <span className="blog-card-label">Date:</span>
                      <span className="blog-card-value">
                        {post.publishedAt 
                          ? new Date(post.publishedAt).toLocaleDateString()
                          : post.createdAt 
                          ? new Date(post.createdAt).toLocaleDateString()
                          : '-'}
                      </span>
                    </div>
                  </div>
                  <div className="blog-card-actions">
                    <button onClick={() => handleEdit(post)} className="btn btn-small">Edit</button>
                    {!post.publishedAt && post.previewToken && (
                      <button
                        type="button"
                        onClick={() => copyPreviewLink(post)}
                        className="btn btn-small"
                      >
                        Copy preview link
                      </button>
                    )}
                    <button onClick={() => post._id && handleDelete(post._id)} className="btn btn-small btn-danger">
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      <style jsx>{`
        .admin-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: var(--spacing-lg);
          flex-wrap: wrap;
          gap: var(--spacing-md);
        }

        .admin-header h1 {
          flex: 1;
          min-width: 0;
        }

        .admin-form-modal {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }

        .admin-form-content {
          background: #fff;
          padding: var(--spacing-xl);
          border-radius: 8px;
          max-width: 900px;
          width: 90%;
          max-height: 90vh;
          overflow-y: auto;
        }

        @media (max-width: 768px) {
          .admin-form-content {
            width: 95%;
            padding: var(--spacing-md);
            max-height: 95vh;
          }

          .form-group input,
          .form-group textarea {
            min-height: 44px;
            font-size: 16px;
          }

          .form-actions {
            flex-direction: column;
          }

          .form-actions .btn {
            width: 100%;
          }
        }

        .admin-form-content h2 {
          margin-bottom: var(--spacing-md);
        }

        .form-group {
          margin-bottom: var(--spacing-md);
        }

        .form-group label {
          display: block;
          margin-bottom: 0.5rem;
          font-weight: 500;
        }

        .form-group input,
        .form-group textarea {
          width: 100%;
          padding: 0.75rem;
          border: 1px solid var(--warm-grey-3);
          border-radius: 4px;
          font-family: inherit;
          font-size: 16px;
        }

        .form-group textarea {
          resize: vertical;
        }

        .form-actions {
          display: flex;
          gap: var(--spacing-sm);
          margin-top: var(--spacing-md);
        }

        .btn {
          padding: 0.75rem 1.5rem;
          border: none;
          border-radius: 4px;
          cursor: pointer;
          font-size: 16px;
          font-weight: 500;
          transition: all 0.3s ease;
          background-color: var(--sbd-gold);
          color: #fff;
        }

        .btn:hover:not(:disabled) {
          background-color: var(--sbd-brown);
        }

        .btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .btn-secondary {
          background-color: transparent;
          border: 2px solid var(--sbd-gold);
          color: var(--sbd-brown);
        }

        .btn-secondary:hover:not(:disabled) {
          background-color: var(--sbd-gold);
          color: #fff;
        }

        .admin-table-container {
          background: #fff;
          border-radius: 8px;
          padding: var(--spacing-md);
          overflow-x: auto;
          width: 100%;
          max-width: 100%;
        }

        @media (max-width: 768px) {
          .admin-table-container {
            padding: var(--spacing-xs);
            border-radius: 4px;
          }

          .blog-card {
            padding: var(--spacing-xs);
          }

          .blog-card-content {
            margin-bottom: var(--spacing-xs);
          }

          .blog-card-field {
            margin-bottom: var(--spacing-xs);
          }

          .blog-card-label {
            margin-bottom: 0.125rem;
          }
        }

        .admin-table-desktop {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
          min-width: 800px;
        }

        .blog-cards-mobile {
          display: none;
        }

        .admin-table-desktop th,
        .admin-table-desktop td {
          padding: var(--spacing-sm);
          text-align: left;
          border-bottom: 1px solid var(--warm-grey-1);
          overflow: hidden;
          word-wrap: break-word;
        }

        .admin-table-desktop th {
          font-weight: 600;
          color: var(--sbd-brown);
        }

        .admin-table-desktop th:nth-child(1) {
          width: 30%;
        }

        .admin-table-desktop th:nth-child(2) {
          width: 15%;
        }

        .admin-table-desktop th:nth-child(3) {
          width: 10%;
        }

        .admin-table-desktop th:nth-child(4) {
          width: 15%;
        }

        .admin-table-desktop th:nth-child(5) {
          width: 30%;
        }

        .blog-card {
          background: #fff;
          border: 1px solid var(--warm-grey-1);
          border-radius: 8px;
          padding: var(--spacing-md);
          margin-bottom: var(--spacing-md);
        }

        .blog-card:last-child {
          margin-bottom: 0;
        }

        .blog-card-empty {
          background: #fff;
          border: 1px solid var(--warm-grey-1);
          border-radius: 8px;
          padding: var(--spacing-lg);
          text-align: center;
          color: var(--ws-muted);
        }

        .blog-card-content {
          margin-bottom: var(--spacing-md);
        }

        .blog-card-field {
          display: flex;
          flex-direction: column;
          margin-bottom: var(--spacing-sm);
        }

        .blog-card-field:last-child {
          margin-bottom: 0;
        }

        .blog-card-label {
          font-weight: 600;
          color: var(--sbd-brown);
          font-size: 14px;
          margin-bottom: 0.25rem;
        }

        .blog-card-value {
          color: var(--ws-muted);
          font-size: 16px;
          word-wrap: break-word;
        }

        .blog-card-actions {
          display: flex;
          flex-direction: column;
          gap: var(--spacing-sm);
        }

        .btn-small {
          padding: 0.75rem 1rem;
          font-size: 16px;
          min-height: 44px;
          width: 100%;
        }

        @media (max-width: 768px) {
          .admin-table-desktop {
            display: none;
          }

          .blog-cards-mobile {
            display: block;
          }
        }

        .btn-danger {
          background: #dc3545;
          color: #fff;
        }

        .btn-danger:hover {
          background: #c82333;
        }

        .upload-status {
          color: var(--ws-gold-ink);
          font-size: 14px;
          margin-top: 0.5rem;
        }

        .image-preview {
          margin-top: 1rem;
        }
      `}</style>
    </div>
  );
}
