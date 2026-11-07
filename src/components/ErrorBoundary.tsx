import React from 'react'
export class ErrorBoundary extends React.Component<React.PropsWithChildren, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  render() { if (this.state.error) return <div className="fatal"><h1>SchemaGrid hit an unexpected problem</h1><p>{this.state.error.message}</p><button className="btn btn-primary" onClick={() => location.reload()}>Reload workspace</button></div>; return this.props.children }
}
