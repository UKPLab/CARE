import os
import sys
from datetime import date

sys.path.insert(0, os.path.abspath('../..'))

# Configuration file for the Sphinx documentation builder.
#
# For the full list of built-in configuration values, see the documentation:
# https://www.sphinx-doc.org/en/master/usage/configuration.html

# -- Project information -----------------------------------------------------
# https://www.sphinx-doc.org/en/master/usage/configuration.html#project-information

project = 'CARE'
copyright = f'2022-{date.today().year} Team CARE'
author = 'Team CARE'

# -- General configuration ---------------------------------------------------
# https://www.sphinx-doc.org/en/master/usage/configuration.html#general-configuration

extensions = [
    'sphinx.ext.autodoc',  # Core library for html generation from docstrings.
    'sphinx.ext.napoleon',  # Support for NumPy and Google style docstrings.
    'sphinx.ext.autosummary',  # Create neat summary tables for modules/classes/methods etc.
    'sphinx.ext.intersphinx',  # Link to other projects' documentation.
    'sphinx.ext.viewcode',  # Add a link to the Python source code of documented object.
    'sphinx.ext.todo',  # Support for to do items.
    'sphinx.ext.extlinks', # Support for external links.
    'sphinx.ext.autosectionlabel', # Support for autolabeling sections.,
    'sphinx_js', # Parse and document js scripts using JSDoc. 
    'sphinxcontrib.openapi', # Render the REST API description (_static/openapi.json).
]
autosummary_generate = True  # Turn on sphinx.rpcs.autosummary
js_source_path = ['../../backend/webserver/sockets']
jsdoc_config_path = '/docs/jsdoc.config.js'


autodoc_default_options = {
    'members': True,
    'show-inheritance': True,
    'member-order': 'bysource',
    'special-members': '__init__',
    'undoc-members': True,
    'exclude-members': '__weakref__',
}
autoclass_content = 'both'  # Include both class docstring and __init__ docstring in class documentation.

templates_path = ['_templates']
exclude_patterns = []

# -- Options for HTML output -------------------------------------------------
# https://www.sphinx-doc.org/en/master/usage/configuration.html#options-for-html-output

html_theme = 'sphinx_rtd_theme'
html_static_path = ['_static']

