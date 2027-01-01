import { Component, type ReactNode } from "react";

/** When one page breaks, the menu stays and the page says so, instead of an empty window. What was saved is safe: it is on the server. */
export default class Caught extends Component<{ where: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidUpdate(before: { where: string }) { if (before.where !== this.props.where && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" role="alert">
        <h1>This page stopped working</h1>
        <p>Everything that was saved is safe. What you were typing just now may have to be typed again.</p>
        <div className="row"><button type="button" className="primary" onClick={() => window.location.reload()}>Open the page again</button><a className="btn" href="/status">Go to Status</a></div>
        <p className="muted small" style={{ marginTop: "1rem" }}>If it happens again, send this line to whoever looks after the software: {this.state.error.message.slice(0, 200)}</p>
      </div>
    );
  }
}
